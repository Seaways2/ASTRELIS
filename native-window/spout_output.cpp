// Spout2 senders for the live output pages (docs/notes/LIVE-OUTPUT-PLAN.md, section 6).
// Electron renders each page off screen and hands over every frame as a shared
// Direct3D 11 texture; send() copies it, on the GPU, to the shared texture that
// Spout receivers (OBS Spout2 Capture, TouchDesigner, Resolume) open by name.
//
// send() works on a libuv worker thread: a receiver that holds the texture can
// make it wait, and the app's main thread must not. One lock covers the device
// and all senders, so frames of different pages follow one another.
#define NAPI_VERSION 8
#include <node_api.h>

#include <d3d11_1.h>
#include <dxgi1_2.h>
#include <wrl/client.h>

#include <algorithm>
#include <cstdio>
#include <cstring>
#include <iterator>
#include <map>
#include <memory>
#include <mutex>
#include <set>
#include <string>
#include <vector>

#include "third_party/spout2/SpoutFrameCount.h"
#include "third_party/spout2/SpoutSenderNames.h"

using Microsoft::WRL::ComPtr;

namespace {

/** How long a frame may wait for Chromium's or a receiver's access to a texture, and for the GPU copy. */
constexpr DWORD kWaitMs = 100;

struct Sender {
  /** As registered: Spout adds _1, _2... when another program already uses the name. */
  char name[SpoutMaxSenderNameLen]{};
  UINT width = 0;
  UINT height = 0;
  DXGI_FORMAT format = DXGI_FORMAT_UNKNOWN;
  ComPtr<ID3D11Texture2D> texture;
  spoutFrameCount frames;
};

struct Failure {
  const char* step;
  HRESULT code;
};

struct Sent {
  std::string name;
  /** The graphics card in use, when this frame opened it: textures of the other senders are gone, they need a new frame. */
  std::string adapter;
};

std::string describe(const Failure& failure) {
  char text[96];
  std::snprintf(text, sizeof text, "%s 0x%08lX", failure.step, static_cast<unsigned long>(failure.code));
  return text;
}

void check(HRESULT result, const char* step) {
  if (FAILED(result)) throw Failure{step, result};
}

class Output {
 public:
  Sent send(const std::string& name, HANDLE handle, UINT width, UINT height) {
    const std::lock_guard<std::mutex> guard(lock_);
    Sent sent;
    const ComPtr<ID3D11Texture2D> frame = open(handle, sent.adapter);
    D3D11_TEXTURE2D_DESC desc{};
    frame->GetDesc(&desc);
    // The page is laid out at least as large as the output (a display scale may add a pixel or two).
    if (desc.Width < width || desc.Height < height) throw Failure{"frame size", E_INVALIDARG};

    Sender& sender = prepare(name, width, height, desc.Format);
    sent.name = sender.name;

    // Chromium shares the frame with or without a keyed mutex; without one it
    // must not reuse the texture before the copy is done (the wait below).
    ComPtr<IDXGIKeyedMutex> keyed;
    if (SUCCEEDED(frame.As(&keyed)) && keyed) {
      const HRESULT acquired = keyed->AcquireSync(0, kWaitMs);
      if (acquired != S_OK) throw Failure{"frame access", acquired};
    }
    const bool free = sender.frames.CheckTextureAccess(sender.texture.Get());
    if (free) {
      const D3D11_BOX box{0, 0, 0, width, height, 1};
      context_->CopySubresourceRegion(sender.texture.Get(), 0, 0, 0, 0, frame.Get(), 0, &box);
      context_->End(copied_.Get());
      dxgi_->EnqueueSetEvent(finished_);
      context_->Flush();
      sender.frames.SetNewFrame();
    }
    // Also after a failed wait: the lock of a receiver that crashed passes to this
    // thread, and would stay taken for every other receiver.
    sender.frames.AllowTextureAccess(sender.texture.Get());
    if (keyed) keyed->ReleaseSync(0);
    if (!free) throw Failure{"receiver holds the texture", E_ABORT};
    waitForCopy();
    return sent;
  }

  /**
   * Announces the sender's last frame again. A still page draws nothing, but receivers
   * only fetch a picture when the frame count moves: one opened later would stay empty.
   */
  void repeat(const std::string& name) {
    const std::lock_guard<std::mutex> guard(lock_);
    const auto found = senders_.find(name);
    if (found != senders_.end() && found->second->texture) found->second->frames.SetNewFrame();
  }

  void close(const std::string& name) {
    const std::lock_guard<std::mutex> guard(lock_);
    const auto found = senders_.find(name);
    if (found == senders_.end()) return;
    release(*found->second);
    senders_.erase(found);
    // Nothing left to send: give the graphics memory back.
    if (senders_.empty()) drop();
  }

  void closeAll() {
    const std::lock_guard<std::mutex> guard(lock_);
    for (auto& entry : senders_) release(*entry.second);
    senders_.clear();
    drop();
  }

 private:
  void release(Sender& sender) {
    sender.texture.Reset();
    names_.ReleaseSenderName(sender.name);
    sender.frames.CleanupFrameCount();
  }

  void drop() {
    for (auto& entry : senders_) entry.second->texture.Reset();
    copied_.Reset();
    dxgi_.Reset();
    if (context_) context_->Flush();
    context_.Reset();
    device_.Reset();
  }

  /** The frame on our device; the first one (or one after a driver reset) finds the card Chromium renders on. */
  ComPtr<ID3D11Texture2D> open(HANDLE handle, std::string& adapterName) {
    ComPtr<ID3D11Texture2D> frame;
    HRESULT result = E_FAIL;
    if (device_) {
      result = device_->OpenSharedResource1(handle, IID_PPV_ARGS(&frame));
      if (SUCCEEDED(result)) return frame;
      if (FAILED(device_->GetDeviceRemovedReason())) drop();
    }
    ComPtr<IDXGIFactory1> factory;
    check(CreateDXGIFactory1(IID_PPV_ARGS(&factory)), "DXGI factory");
    ComPtr<IDXGIAdapter1> adapter;
    for (UINT index = 0; factory->EnumAdapters1(index, adapter.ReleaseAndGetAddressOf()) == S_OK; index++) {
      ComPtr<ID3D11Device> device;
      ComPtr<ID3D11DeviceContext> context;
      const HRESULT created = D3D11CreateDevice(adapter.Get(), D3D_DRIVER_TYPE_UNKNOWN, nullptr,
        D3D11_CREATE_DEVICE_BGRA_SUPPORT, nullptr, 0, D3D11_SDK_VERSION, &device, nullptr, &context);
      ComPtr<ID3D11Device1> device1;
      ComPtr<IDXGIDevice2> dxgi;
      if (FAILED(created) || FAILED(device.As(&device1)) || FAILED(device.As(&dxgi))) continue;
      const HRESULT opened = device1->OpenSharedResource1(handle, IID_PPV_ARGS(&frame));
      if (FAILED(opened)) { result = opened; continue; }
      ComPtr<ID3D11Query> query;
      const D3D11_QUERY_DESC event{D3D11_QUERY_EVENT, 0};
      check(device->CreateQuery(&event, &query), "copy query");
      drop();
      device_ = device1;
      dxgi_ = dxgi;
      context_ = context;
      copied_ = query;
      DXGI_ADAPTER_DESC1 desc{};
      adapter->GetDesc1(&desc);
      char text[sizeof desc.Description * 2]{};
      WideCharToMultiByte(CP_UTF8, 0, desc.Description, -1, text, sizeof text - 1, nullptr, nullptr);
      adapterName = text[0] ? text : "unknown adapter";
      return frame;
    }
    throw Failure{"open frame", result};
  }

  /**
   * Whether the sender's own memory can be made. It is refused while another ASTRELIS, run as
   * administrator, sends under this name. CreateSender must not find that out: it then unlocks the
   * list once too often, and no sender could register again. Let go at once, or the name of a
   * crashed run would look alive to CleanSenders.
   */
  static bool free(const std::string& name) {
    SpoutSharedMemory own;
    return own.Create(name.c_str(), sizeof(SharedTextureInfo)) != SPOUT_CREATE_FAILED;
  }

  /** The named sender with a shared texture of this size; made on the first frame. */
  Sender& prepare(const std::string& name, UINT width, UINT height, DXGI_FORMAT format) {
    auto found = senders_.find(name);
    if (found != senders_.end()) {
      const Sender& current = *found->second;
      if (current.texture && current.width == width && current.height == height && current.format == format) return *found->second;
    }
    // Refused while a program run as administrator made the list first: receivers could not
    // find the sender. Each frame tries again, so it goes on once that program is closed.
    std::set<std::string> listed;
    if (found == senders_.end() && (!names_.GetSenderNames(&listed) || !free(name))) throw Failure{"sender list", E_ACCESSDENIED};
    D3D11_TEXTURE2D_DESC desc{};
    desc.Width = width;
    desc.Height = height;
    desc.MipLevels = 1;
    desc.ArraySize = 1;
    desc.Format = format;
    desc.SampleDesc.Count = 1;
    desc.Usage = D3D11_USAGE_DEFAULT;
    desc.BindFlags = D3D11_BIND_RENDER_TARGET | D3D11_BIND_SHADER_RESOURCE;
    // A plain shared handle, as every Spout receiver expects.
    desc.MiscFlags = D3D11_RESOURCE_MISC_SHARED;
    ComPtr<ID3D11Texture2D> texture;
    check(device_->CreateTexture2D(&desc, nullptr, &texture), "shared texture");
    ComPtr<IDXGIResource> resource;
    HANDLE share = nullptr;
    check(texture.As(&resource), "shared texture");
    check(resource->GetSharedHandle(&share), "shared handle");

    if (found == senders_.end()) {
      auto sender = std::make_unique<Sender>();
      strncpy_s(sender->name, name.c_str(), _TRUNCATE);
      // A crash leaves the name behind; without this the next start would be "name_1".
      names_.CleanSenders();
      if (!names_.CreateSender(sender->name, width, height, share, format)) {
        names_.ReleaseSenderName(sender->name);
        throw Failure{"sender name", E_FAIL};
      }
      // CreateSender does not say when the name did not get into the list (busy or full).
      if (!names_.FindSenderName(sender->name)) {
        names_.ReleaseSenderName(sender->name);
        throw Failure{"sender list", E_FAIL};
      }
      sender->frames.CreateAccessMutex(sender->name);
      sender->frames.EnableFrameCount(sender->name);
      found = senders_.emplace(name, std::move(sender)).first;
    } else if (!names_.UpdateSender(found->second->name, width, height, share, format)) {
      throw Failure{"sender update", E_FAIL};
    }
    Sender& sender = *found->second;
    sender.texture = texture;
    sender.width = width;
    sender.height = height;
    sender.format = format;
    return sender;
  }

  /** The query says whether the copy is done; the event only wakes this thread in time (Sleep(1) can take 16 ms). */
  void waitForCopy() {
    const ULONGLONG until = GetTickCount64() + kWaitMs;
    for (;;) {
      const HRESULT done = context_->GetData(copied_.Get(), nullptr, 0, 0);
      if (done == S_OK) return;
      check(done, "copy");
      if (GetTickCount64() > until) throw Failure{"copy", HRESULT_FROM_WIN32(WAIT_TIMEOUT)};
      WaitForSingleObject(finished_, 2);
    }
  }

  std::mutex lock_;
  ComPtr<ID3D11Device1> device_;
  ComPtr<ID3D11DeviceContext> context_;
  ComPtr<ID3D11Query> copied_;
  ComPtr<IDXGIDevice2> dxgi_;
  const HANDLE finished_ = CreateEventW(nullptr, FALSE, FALSE, nullptr);
  spoutSenderNames names_;
  std::map<std::string, std::unique_ptr<Sender>> senders_;
};

/** Never destroyed: closeAll runs when Node shuts down, while Direct3D is still loaded. */
Output& output() {
  static Output* const instance = new Output();
  return *instance;
}

struct Job {
  napi_async_work work = nullptr;
  napi_deferred deferred = nullptr;
  std::string name;
  /** Null: repeat the last frame. */
  HANDLE handle = nullptr;
  UINT width = 0;
  UINT height = 0;
  Sent sent;
  std::string error;
};

napi_value text(napi_env env, const std::string& value) {
  napi_value result = nullptr;
  napi_create_string_utf8(env, value.c_str(), value.size(), &result);
  return result;
}

bool readText(napi_env env, napi_value value, std::string& result) {
  size_t length = 0;
  if (napi_get_value_string_utf8(env, value, nullptr, 0, &length) != napi_ok || length == 0 || length >= SpoutMaxSenderNameLen) return false;
  std::vector<char> buffer(length + 1);
  if (napi_get_value_string_utf8(env, value, buffer.data(), buffer.size(), &length) != napi_ok) return false;
  result.assign(buffer.data(), length);
  return true;
}

void runSend(napi_env, void* data) {
  Job& job = *static_cast<Job*>(data);
  try {
    if (job.handle) job.sent = output().send(job.name, job.handle, job.width, job.height);
    else output().repeat(job.name);
  } catch (const Failure& failure) {
    job.error = describe(failure);
  } catch (const std::exception& error) {
    job.error = error.what();
  }
}

void finishSend(napi_env env, napi_status status, void* data) {
  const std::unique_ptr<Job> job(static_cast<Job*>(data));
  if (status != napi_ok && job->error.empty()) job->error = "cancelled";
  if (job->error.empty()) {
    napi_value result = nullptr;
    napi_create_object(env, &result);
    napi_set_named_property(env, result, "name", text(env, job->sent.name));
    if (!job->sent.adapter.empty()) napi_set_named_property(env, result, "adapter", text(env, job->sent.adapter));
    napi_resolve_deferred(env, job->deferred, result);
  } else {
    napi_value error = nullptr;
    napi_create_error(env, nullptr, text(env, job->error), &error);
    napi_reject_deferred(env, job->deferred, error);
  }
  napi_delete_async_work(env, job->work);
}

napi_value queue(napi_env env, std::unique_ptr<Job> job) {
  napi_value promise = nullptr;
  napi_create_promise(env, &job->deferred, &promise);
  napi_create_async_work(env, nullptr, text(env, "astrelis-spout"), runSend, finishSend, job.get(), &job->work);
  napi_queue_async_work(env, job->work);
  job.release();
  return promise;
}

/** send(name, handle: Buffer, width, height): Promise<{ name, adapter? }>. The frame may be released once it settles. */
napi_value send(napi_env env, napi_callback_info info) {
  size_t count = 4;
  napi_value args[4];
  napi_get_cb_info(env, info, &count, args, nullptr, nullptr);
  auto job = std::make_unique<Job>();
  void* bytes = nullptr;
  size_t length = 0;
  if (count != 4 || !readText(env, args[0], job->name) || napi_get_buffer_info(env, args[1], &bytes, &length) != napi_ok
      || length != sizeof(HANDLE) || napi_get_value_uint32(env, args[2], &job->width) != napi_ok
      || napi_get_value_uint32(env, args[3], &job->height) != napi_ok
      || job->width == 0 || job->height == 0 || job->width > D3D11_REQ_TEXTURE2D_U_OR_V_DIMENSION || job->height > D3D11_REQ_TEXTURE2D_U_OR_V_DIMENSION) {
    napi_throw_type_error(env, nullptr, "send(name, handle, width, height)");
    return nullptr;
  }
  std::memcpy(&job->handle, bytes, sizeof(HANDLE));
  if (!job->handle) {
    napi_throw_type_error(env, nullptr, "send: no texture handle");
    return nullptr;
  }
  return queue(env, std::move(job));
}

/** repeat(name): Promise. For a page that stands still, see Output::repeat. */
napi_value repeat(napi_env env, napi_callback_info info) {
  size_t count = 1;
  napi_value args[1];
  napi_get_cb_info(env, info, &count, args, nullptr, nullptr);
  auto job = std::make_unique<Job>();
  if (count != 1 || !readText(env, args[0], job->name)) {
    napi_throw_type_error(env, nullptr, "repeat(name)");
    return nullptr;
  }
  return queue(env, std::move(job));
}

/** close(name): the sender disappears from the receivers' lists. */
napi_value close(napi_env env, napi_callback_info info) {
  size_t count = 1;
  napi_value args[1];
  std::string name;
  napi_get_cb_info(env, info, &count, args, nullptr, nullptr);
  if (count != 1 || !readText(env, args[0], name)) {
    napi_throw_type_error(env, nullptr, "close(name)");
    return nullptr;
  }
  output().close(name);
  return nullptr;
}

napi_value init(napi_env env, napi_value exports) {
  const napi_property_descriptor methods[] = {
    {"send", nullptr, send, nullptr, nullptr, nullptr, napi_enumerable, nullptr},
    {"repeat", nullptr, repeat, nullptr, nullptr, nullptr, napi_enumerable, nullptr},
    {"close", nullptr, close, nullptr, nullptr, nullptr, napi_enumerable, nullptr},
  };
  napi_define_properties(env, exports, std::size(methods), methods);
  napi_add_env_cleanup_hook(env, [](void*) { output().closeAll(); }, nullptr);
  return exports;
}

}  // namespace

NAPI_MODULE(NODE_GYP_MODULE_NAME, init)
