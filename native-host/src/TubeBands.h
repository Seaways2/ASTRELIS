#pragma once
#include <array>
#include <complex>
#include <cmath>
#include <algorithm>
#include <type_traits>

// Status-thread analysis of the full-rate snapshots. No work or allocation
// is added to the device callback. Keep the pre-existing mono spectrum intact.
template <size_t N>
std::array<double, 3> tubeBands(const std::array<float, N>& pcm, double rate) {
    static_assert(N >= 32 && (N & (N - 1)) == 0);
    if (!std::isfinite(rate) || rate < 1000) return {};
    std::array<std::complex<double>, N> bins {};
    double windowPower = 0;
    constexpr double pi = 3.14159265358979323846;
    static const auto window = [] {
        std::array<double, N> weights {};
        for (size_t i=0; i<N; ++i) weights[i]=.5-.5*std::cos(2*pi*static_cast<double>(i)/(N-1));
        return weights;
    }();
    // A direct HDMI snapshot can be shorter than a single bass period.
    // Reserve its local mean for the unresolved low band, then remove that
    // component before windowing to avoid reporting it again as midrange.
    double localMean = 0;
    if (rate / N >= 250) {
        for (const auto x : pcm) if (std::isfinite(x)) localMean += x;
        localMean /= N;
    }
    for (size_t i=0;i<N;++i) {
        const double w=window[i];
        bins[i]=((std::isfinite(pcm[i])?pcm[i]:0)-localMean)*w; windowPower+=w*w;
    }
    for (size_t i=1,j=0;i<N;++i) {
        size_t bit=N>>1;
        for (;j&bit;bit>>=1) j^=bit;
        j^=bit;
        if(i<j) std::swap(bins[i],bins[j]);
    }
    for (size_t length=2;length<=N;length*=2) {
        const auto step=std::polar(1.0,-2*pi/static_cast<double>(length));
        for (size_t offset=0;offset<N;offset+=length) {
            std::complex<double> factor(1,0);
            for(size_t i=0;i<length/2;++i) {
                const auto even=bins[offset+i],odd=bins[offset+i+length/2]*factor;
                bins[offset+i]=even+odd;bins[offset+i+length/2]=even-odd;factor*=step;
            }
        }
    }
    std::array<double,3> energy {localMean*localMean,0,0};
    for(size_t i=1;i<N/2;++i) {
        const double hz=static_cast<double>(i)*rate/N;
        if(hz<20||hz>=std::min(16000.0,rate/2)) continue;
        energy[hz<250?0:hz<4000?1:2]+=2*std::norm(bins[i])/(N*windowPower);
    }
    for(auto& v:energy) v=std::sqrt(std::max(0.0,v));
    return energy;
}
template <size_t N>
void publishTubeBands(juce::DynamicObject& object, const std::array<float,N>& left,
                      const std::array<float,N>& right, double rate) {
    juce::Array<juce::var> l,r;
    for(const auto v:tubeBands(left,rate)) l.add(v);
    for(const auto v:tubeBands(right,rate)) r.add(v);
    object.setProperty("nativeBandLeft",l);object.setProperty("nativeBandRight",r);
}
