// Faces in a picture, by Windows.Media.FaceAnalysis on this machine.
//
// Chromium's own FaceDetector does the same, but its service no longer starts
// on Windows in Electron 41 to 45. The covers' framing (src/utils/faceFraming.ts)
// asks here instead.

#include <node_api.h>
#include <windows.h>
#include <winrt/Windows.Foundation.h>
#include <winrt/Windows.Foundation.Collections.h>
#include <winrt/Windows.Graphics.Imaging.h>
#include <winrt/Windows.Media.FaceAnalysis.h>
#include <winrt/Windows.Storage.Streams.h>
#include <cstdint>
#include <cstring>
#include <memory>
#include <string>
#include <vector>

namespace {

using winrt::Windows::Graphics::Imaging::BitmapBounds;
using winrt::Windows::Graphics::Imaging::BitmapPixelFormat;
using winrt::Windows::Graphics::Imaging::SoftwareBitmap;
using winrt::Windows::Media::FaceAnalysis::FaceDetector;

constexpr uint32_t maximumSide = 2048;

struct Job {
  std::vector<uint8_t> pixels;
  uint32_t width = 0, height = 0;
  std::vector<BitmapBounds> faces;
  std::string error;
  napi_deferred deferred = nullptr;
  napi_async_work work = nullptr;
};

/** On a thread of Node's pool: nothing here may throw. */
void run(napi_env, void* data) {
  auto* job = static_cast<Job*>(data);
  const HRESULT apartment = CoInitializeEx(nullptr, COINIT_MULTITHREADED);
  try {
    // Windows N without the media pack, and some server editions, have none.
    if (!FaceDetector::IsSupported()) job->error = "UNSUPPORTED";
    else {
      winrt::Windows::Storage::Streams::Buffer buffer(static_cast<uint32_t>(job->pixels.size()));
      std::memcpy(buffer.data(), job->pixels.data(), job->pixels.size());
      buffer.Length(static_cast<uint32_t>(job->pixels.size()));
      const auto bitmap = SoftwareBitmap::CreateCopyFromBuffer(buffer, BitmapPixelFormat::Gray8,
        static_cast<int32_t>(job->width), static_cast<int32_t>(job->height));
      const auto detector = FaceDetector::CreateAsync().get();
      for (const auto& face : detector.DetectFacesAsync(bitmap).get()) job->faces.push_back(face.FaceBox());
    }
  }
  // The class is not registered where the feature is not installed.
  catch (const winrt::hresult_class_not_registered&) { job->error = "UNSUPPORTED"; }
  catch (const winrt::hresult_error& error) { job->error = "FAILED " + std::to_string(static_cast<int32_t>(error.code())); }
  catch (...) { job->error = "FAILED"; }
  if (SUCCEEDED(apartment)) CoUninitialize();
}

napi_value text(napi_env env, const std::string& value) {
  napi_value result = nullptr;
  napi_create_string_utf8(env, value.c_str(), value.size(), &result);
  return result;
}

void finish(napi_env env, napi_status, void* data) {
  const std::unique_ptr<Job> job(static_cast<Job*>(data));
  if (job->error.empty()) {
    napi_value faces = nullptr;
    napi_create_array_with_length(env, job->faces.size(), &faces);
    for (size_t index = 0; index < job->faces.size(); ++index) {
      const auto& box = job->faces[index];
      const std::pair<const char*, uint32_t> fields[] { { "x", box.X }, { "y", box.Y }, { "width", box.Width }, { "height", box.Height } };
      napi_value face = nullptr;
      napi_create_object(env, &face);
      for (const auto& [name, number] : fields) {
        napi_value value = nullptr;
        napi_create_uint32(env, number, &value);
        napi_set_named_property(env, face, name, value);
      }
      napi_set_element(env, faces, static_cast<uint32_t>(index), face);
    }
    napi_resolve_deferred(env, job->deferred, faces);
  } else {
    napi_value error = nullptr;
    napi_create_error(env, nullptr, text(env, job->error), &error);
    napi_reject_deferred(env, job->deferred, error);
  }
  napi_delete_async_work(env, job->work);
}

/** detect(gray: Buffer, width, height): Promise<{ x, y, width, height }[]>, one byte per pixel; rejects with "UNSUPPORTED" where Windows has no face analysis. */
napi_value detect(napi_env env, napi_callback_info info) {
  size_t count = 3;
  napi_value args[3];
  napi_get_cb_info(env, info, &count, args, nullptr, nullptr);
  auto job = std::make_unique<Job>();
  void* bytes = nullptr;
  size_t length = 0;
  if (count != 3 || napi_get_buffer_info(env, args[0], &bytes, &length) != napi_ok
      || napi_get_value_uint32(env, args[1], &job->width) != napi_ok || napi_get_value_uint32(env, args[2], &job->height) != napi_ok
      || job->width == 0 || job->height == 0 || job->width > maximumSide || job->height > maximumSide
      || length != static_cast<size_t>(job->width) * job->height) {
    napi_throw_type_error(env, nullptr, "detect(gray, width, height)");
    return nullptr;
  }
  job->pixels.assign(static_cast<uint8_t*>(bytes), static_cast<uint8_t*>(bytes) + length);
  napi_value promise = nullptr;
  napi_create_promise(env, &job->deferred, &promise);
  napi_create_async_work(env, nullptr, text(env, "astrelis-faces"), run, finish, job.get(), &job->work);
  napi_queue_async_work(env, job->work);
  job.release();
  return promise;
}

napi_value init(napi_env env, napi_value exports) {
  napi_value function = nullptr;
  napi_create_function(env, "detect", NAPI_AUTO_LENGTH, detect, nullptr, &function);
  napi_set_named_property(env, exports, "detect", function);
  return exports;
}

}

NAPI_MODULE(face_detect, init)
