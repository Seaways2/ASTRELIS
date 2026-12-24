#include "PlaybackEngine.h"
#include <chrono>
#include <iostream>
#include <stdexcept>
#include <thread>

namespace {
using Clock = std::chrono::steady_clock;

void require(bool condition, const char* message)
{
    if (!condition) throw std::runtime_error(message);
}

template <typename Predicate>
bool waitUntil(Predicate&& predicate, int timeoutMs = 1000)
{
    const auto end = Clock::now() + std::chrono::milliseconds(timeoutMs);
    do {
        if (predicate()) return true;
        std::this_thread::sleep_for(std::chrono::milliseconds(2));
    } while (Clock::now() < end);
    return predicate();
}

struct FixtureDirectory {
    juce::File directory = juce::File::getSpecialLocation(juce::File::tempDirectory)
        .getNonexistentChildFile("auralis-lifecycle-self-test", "", false);
    FixtureDirectory() { require(directory.createDirectory().wasOk(), "Cannot create test fixture directory"); }
    ~FixtureDirectory() { directory.deleteRecursively(); }
};

void writeAudioFixture(const juce::File& target, juce::AudioFormat& format)
{
    auto stream = target.createOutputStream();
    require(stream != nullptr, "Cannot create audio fixture");
    std::unique_ptr<juce::AudioFormatWriter> writer(format.createWriterFor(stream.get(), 48000.0, 2, 24, {}, 0));
    require(writer != nullptr, "Cannot create fixture audio writer");
    stream.release();
    juce::AudioBuffer<float> samples(2, 48000 * 4);
    for (int channel = 0; channel < 2; ++channel)
        for (int i = 0; i < samples.getNumSamples(); ++i)
            samples.setSample(channel, i, i < 48000 * 2 ? 0.25f : -0.5f);
    require(writer->writeFromAudioSampleBuffer(samples, 0, samples.getNumSamples()), "Cannot write audio fixture");
}

class SnapshotTestPlugin final : public juce::AudioPluginInstance {
public:
    SnapshotTestPlugin(std::atomic<bool>& captured, std::atomic<int>& callbacks, std::atomic<int>& duringCapture)
        : snapshotCaptured(captured), audioCallbacks(callbacks), callbacksDuringCapture(duringCapture) {}
    const juce::String getName() const override { return "Lifecycle snapshot test"; }
    void fillInPluginDescription(juce::PluginDescription& description) const override { description.name = getName(); }
    void prepareToPlay(double, int) override {}
    void releaseResources() override {}
    void processBlock(juce::AudioBuffer<float>&, juce::MidiBuffer&) override {
        if (!juce::FloatVectorOperations::areDenormalsDisabled()) denormalsReachedPlugin.store(true);
        blocksProcessed.fetch_add(1);
    }
    double getTailLengthSeconds() const override { return 0; }
    bool acceptsMidi() const override { return false; }
    bool producesMidi() const override { return false; }
    juce::AudioProcessorEditor* createEditor() override { return nullptr; }
    bool hasEditor() const override { return false; }
    int getNumPrograms() override { return 1; }
    int getCurrentProgram() override { return 0; }
    void setCurrentProgram(int) override {}
    const juce::String getProgramName(int) override { return {}; }
    void changeProgramName(int, const juce::String&) override {}
    void getStateInformation(juce::MemoryBlock& state) override {
        // A slow plugin: audio must keep running while it describes itself.
        const auto before = audioCallbacks.load();
        std::this_thread::sleep_for(std::chrono::milliseconds(100));
        callbacksDuringCapture.store(audioCallbacks.load() - before);
        // Large but below the supported 64 MiB limit, so that the hash/IO after
        // the capture takes long enough to show whether it allows audio.
        state.setSize(48u * 1024u * 1024u, true);
        snapshotCaptured.store(true, std::memory_order_release);
    }
    void setStateInformation(const void*, int) override {}
    std::atomic<bool> denormalsReachedPlugin { false };
    std::atomic<int> blocksProcessed { 0 };
private:
    std::atomic<bool>& snapshotCaptured;
    std::atomic<int>& audioCallbacks;
    std::atomic<int>& callbacksDuringCapture;
};
}

int PlaybackEngine::runLifecycleSelfTest()
{
    try {
        FixtureDirectory fixtures;
        const auto wav = fixtures.directory.getChildFile("sections.wav");
        const auto flac = fixtures.directory.getChildFile("sections.flac");
        juce::WavAudioFormat wavFormat;
        juce::FlacAudioFormat flacFormat;
        writeAudioFixture(wav, wavFormat);
        writeAudioFixture(flac, flacFormat);
        std::atomic<float> lastSample { 0 };
        std::atomic<bool> snapshotCaptured { false };
        std::atomic<int> postSnapshotCallbacks { 0 };
        std::atomic<int> audioCallbacks { 0 };
        std::atomic<int> callbacksDuringCapture { 0 };
        auto engine = std::unique_ptr<PlaybackEngine>(new PlaybackEngine(false));
        engine->sampleRate = 48000;
        engine->blockSize = 128;
        engine->userFadeMs.store(0);
        engine->volume.store(1);
        // std::jthread joins before engine destruction, including exceptions.
        std::jthread audio([&](std::stop_token stop) {
            juce::AudioBuffer<float> output(2, 128);
            while (!stop.stop_requested()) {
                engine->audioDeviceIOCallbackWithContext(nullptr, 0, output.getArrayOfWritePointers(), 2, 128, {});
                lastSample.store(output.getSample(0, 127), std::memory_order_relaxed);
                ++audioCallbacks;
                if (snapshotCaptured.load(std::memory_order_acquire)) ++postSnapshotCallbacks;
                std::this_thread::sleep_for(std::chrono::milliseconds(2));
            }
        });
        const auto command = [&](const char* type, double value = 0) {
            auto object = std::make_unique<juce::DynamicObject>();
            object->setProperty("type", type);
            object->setProperty("position", value);
            return engine->handleCommand(juce::var(object.release()));
        };
        {
            auto request = std::make_unique<juce::DynamicObject>();
            request->setProperty("type", "status"); request->setProperty("analysis", false);
            const auto light = engine->handleCommand(juce::var(request.release()));
            require(light.hasProperty("position") && !light.hasProperty("nativeFrequency"), "Light status lost transport or computed FFT");
            require(command("status").hasProperty("nativeFrequency"), "Analysis did not resume");
        }
        {
            // window-style: the player's theme for plugin windows; works with no window open, bad values fall back.
            auto appearance = std::make_unique<juce::DynamicObject>();
            appearance->setProperty("theme", "light"); appearance->setProperty("accent", "#D9A441"); appearance->setProperty("accentText", "#8a5a00");
            auto request = std::make_unique<juce::DynamicObject>();
            request->setProperty("type", "window-style"); request->setProperty("appearance", juce::var(appearance.release()));
            require(static_cast<bool>(engine->handleCommand(juce::var(request.release())).getProperty("ok", false)), "window-style was refused");
            require(engine->windowAppearance.light && engine->windowAppearance.accent == juce::Colour(0xffd9a441u)
                && engine->windowAppearance.accentText == juce::Colour(0xff8a5a00u), "window-style was not kept");
            auto garbage = std::make_unique<juce::DynamicObject>();
            garbage->setProperty("type", "window-style"); garbage->setProperty("appearance", "blue");
            require(static_cast<bool>(engine->handleCommand(juce::var(garbage.release())).getProperty("ok", false)), "bad window-style was refused");
            require(!engine->windowAppearance.light && engine->windowAppearance.accent == PluginWindowAppearance {}.accent, "bad window-style did not fall back");
            const auto parsed = PluginWindowAppearance::fromArgument("light,#123abc,#zzzzzz");
            require(parsed.light && parsed.accent == juce::Colour(0xff123abcu) && parsed.accentText == PluginWindowAppearance {}.accentText, "--editor appearance argument");
        }
        const auto assertStoppedQuickly = [&](auto&& stop, const char* message) {
            const auto start = Clock::now();
            stop();
            const auto ms = std::chrono::duration<double, std::milli>(Clock::now() - start).count();
            require(ms < 700, message); // Old JUCE acknowledgement timeout is ~1000 ms.
            require(!engine->transport.isPlaying(), "Transport remained playing after stop");
            require(waitUntil([&] { return lastSample.load() == 0; }), "Stopped file leaked an unprocessed tail");
            return ms;
        };

        for (const auto& file : { wav, flac }) {
            require(static_cast<bool>(engine->loadFile(file.getFullPathName(), "fixture").getProperty("ok", false)), "Fixture load failed");
            require(engine->fileReadAheadThread.isThreadRunning(), "File read-ahead worker is not running");
            require(engine->fileReadAheadThread.getNumClients() == 1, "Expected one bounded read-ahead client");
            command("play");
            require(waitUntil([&] { return lastSample.load() > 0.2f; }), "File did not produce expected first section");
            const auto pauseMs = assertStoppedQuickly([&] { command("pause"); }, "Pause waited for JUCE stop timeout");
            for (const auto position : { 2.5, 0.2, 2.5 }) {
                command("seek", position);
                command("play");
                require(waitUntil([&] { return position > 2 ? lastSample.load() < -0.4f : lastSample.load() > 0.2f; }),
                        "Seek returned stale or missing read-ahead content");
                assertStoppedQuickly([&] { command("pause"); }, "Seek/pause waited for JUCE stop timeout");
            }
            command("seek", 0);
            command("play");
            require(waitUntil([&] { return lastSample.load() > 0.2f; }), "Fade test did not begin playback");
            engine->userFadeMs.store(20);
            command("pause");
            std::this_thread::sleep_for(std::chrono::milliseconds(30));
            const auto fadeStopMs = assertStoppedQuickly([&] { engine->timerCallback(); }, "Fade stop held the audio callback lock");
            engine->userFadeMs.store(0);
            command("seek", 3.99);
            command("play");
            require(waitUntil([&] { return !engine->transport.isPlaying(); }), "Natural EOF no longer completed");
            std::cout << file.getFileExtension() << " pauseMs=" << pauseMs << " fadeStopMs=" << fadeStopMs << " seek/EOF=PASS\n";
        }

        // Replacing an actively playing file exercises the production lock
        // ordering, rather than merely testing AudioTransportSource in isolation.
        engine->loadFile(wav.getFullPathName(), "before-replace");
        command("play");
        require(waitUntil([&] { return lastSample.load() > 0.2f; }), "Replacement test did not begin playback");
        const auto replaceStart = Clock::now();
        const auto replaced = engine->loadFile(flac.getFullPathName(), "after-replace");
        require(static_cast<bool>(replaced.getProperty("ok", false)), "Active file replacement failed");
        const auto replaceMs = std::chrono::duration<double, std::milli>(Clock::now() - replaceStart).count();
        require(replaceMs < 700, "Active file replacement waited for JUCE stop timeout");
        require(engine->fileReadAheadThread.getNumClients() == 1, "Replacement retained an old buffering client");

        auto snapshotPlugin = std::make_unique<SnapshotTestPlugin>(snapshotCaptured, audioCallbacks, callbacksDuringCapture);
        const auto* observedPlugin = snapshotPlugin.get();
        {
            const juce::ScopedLock lock(engine->processLock);
            engine->plugins.push_back({ "snapshot-test", std::move(snapshotPlugin) });
        }
        command("play");
        require(waitUntil([&] { return observedPlugin->blocksProcessed.load() >= 3; }), "The test plugin was not processed");
        require(!observedPlugin->denormalsReachedPlugin.load(), "Plugins run with denormal numbers enabled");
        {
            // Whoever keeps the lock too long costs silence, not a stalled device.
            const juce::ScopedLock lock(engine->processLock);
            const auto before = audioCallbacks.load();
            require(waitUntil([&] { return audioCallbacks.load() >= before + 3; }), "The audio callback waited for a held lock");
            require(engine->callbackLockMisses.load() > 0, "A held lock was not counted");
            require(lastSample.load() == 0, "A buffer without the lock was not silent");
        }
        require(waitUntil([&] { return std::abs(lastSample.load()) > 0.2f; }), "Playback did not go on after a held lock");
        const auto saved = engine->savePluginStates(fixtures.directory.getFullPathName());
        const auto concurrentCallbacks = postSnapshotCallbacks.load();
        require(static_cast<int>(saved.getProperty("saved", 0)) == 1, "Plugin state snapshot was not saved");
        require(callbacksDuringCapture.load() >= 3, "A slow plugin state snapshot blocked audio callbacks");
        require(concurrentCallbacks >= 3, "State hash/IO still blocked audio callbacks after snapshot capture");
        const auto unchanged = engine->savePluginStates();
        require(static_cast<int>(unchanged.getProperty("unchanged", 0)) == 1, "Unchanged plugin state was rewritten");
        {
            const juce::ScopedLock lock(engine->processLock);
            engine->plugins.clear();
        }
        engine->pluginStateDirectory.clear();

        // Online PCM: packets and the callback do not wait for each other.
        require(static_cast<bool>(engine->startBrowserPcm("binaryPipe").getProperty("ok", false)), "Browser PCM did not start");
        std::vector<float> packetSamples(960 * 2, 0.3f);
        AuralisPcmProtocol::PacketMetadata packet {};
        packet.mediaSessionId = 1;
        packet.sampleRate = 48000;
        packet.channelCount = 2;
        packet.frames = 960;
        const auto push = [&] { ++packet.sequence; return engine->handlePipePacket(packet, packetSamples.data()); };
        require(push(), "The first PCM packet was refused");
        {
            const juce::ScopedLock lock(engine->processLock);
            std::atomic<int> accepted { 0 };
            std::jthread pipe([&] { for (int i = 0; i < 20; ++i) if (push()) ++accepted; });
            require(waitUntil([&] { return accepted.load() == 20; }), "PCM packets waited for the audio callback's lock");
        }
        for (int i = 0; i < 40; ++i) require(push(), "A PCM packet was refused");
        {
            const juce::ScopedLock lock(engine->pcmInputLock);
            const auto misses = engine->callbackLockMisses.load();
            require(waitUntil([&] { return lastSample.load() > 0.2f; }), "The audio callback waited for the PCM input");
            require(engine->callbackLockMisses.load() == misses, "The PCM input took the audio callback's lock");
        }
        // Back to a file while packets still arrive: they are refused, not lost in a freed source.
        {
            std::jthread pipe([&](std::stop_token stop) { while (!stop.stop_requested()) push(); });
            for (int i = 0; i < 5; ++i) {
                require(static_cast<bool>(engine->loadFile(wav.getFullPathName(), "after-pcm").getProperty("ok", false)), "File load after PCM failed");
                require(static_cast<bool>(engine->startBrowserPcm("binaryPipe").getProperty("ok", false)), "Browser PCM did not restart");
            }
        }
        require(static_cast<bool>(command("pcm-stop").getProperty("ok", false)), "Browser PCM did not stop");
        require(!push(), "A packet was accepted without a PCM source");
        require(static_cast<bool>(engine->loadFile(wav.getFullPathName(), "before-shutdown").getProperty("ok", false)), "Final file load failed");
        command("play");
        audio.request_stop();
        audio.join();
        const auto shutdownStart = Clock::now();
        // Deliberately close while transport still considers itself playing:
        // there is no device callback left to acknowledge stop during shutdown.
        engine.reset();
        const auto shutdownMs = std::chrono::duration<double, std::milli>(Clock::now() - shutdownStart).count();
        require(shutdownMs < 700, "Offline shutdown waited for a removed audio callback");
        std::cout << "replaceMs=" << replaceMs << " shutdownMs=" << shutdownMs
                  << " concurrentStateCallbacks=" << concurrentCallbacks << "\n";
        std::cout << "Native file playback lifecycle, bounded read-ahead, and state snapshot IO: PASS\n";
        return 0;
    } catch (const std::exception& error) {
        std::cerr << "Native lifecycle self-test: FAIL: " << error.what() << "\n";
        return 1;
    }
}
