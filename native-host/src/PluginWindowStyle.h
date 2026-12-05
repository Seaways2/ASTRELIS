#pragma once
#include <juce_gui_basics/juce_gui_basics.h>

/**
 * The player's appearance, as the plugin windows draw it (2.18.41): dark or
 * light, the theme accent (fills: the pinned button, the title bar's wash) and
 * the accent the player already made readable on its surface (thin marks: the
 * title marker, the pin icon). The defaults draw exactly what earlier builds
 * drew, so a window opened without an appearance looks as before.
 */
struct PluginWindowAppearance
{
    bool light = false;
    juce::Colour accent { 0xff39d9e9 };
    juce::Colour accentText { 0xff72dce7 };

    /** "#rrggbb" only; anything else keeps the fallback. */
    static juce::Colour parseHex(const juce::String& text, juce::Colour fallback)
    {
        const auto value = text.trim();
        if (value.length() != 7 || !value.startsWithChar('#')) return fallback;
        if (!value.substring(1).containsOnly("0123456789abcdefABCDEF")) return fallback;
        return juce::Colour(static_cast<juce::uint32>(0xff000000u | static_cast<juce::uint32>(value.substring(1).getHexValue32())));
    }

    /** {"theme":"dark"|"light","accent":"#rrggbb","accentText":"#rrggbb"}; a bad field keeps its default. */
    static PluginWindowAppearance fromVar(const juce::var& value)
    {
        PluginWindowAppearance appearance;
        if (const auto* object = value.getDynamicObject()) {
            appearance.light = object->getProperty("theme").toString() == "light";
            appearance.accent = parseHex(object->getProperty("accent").toString(), appearance.accent);
            appearance.accentText = parseHex(object->getProperty("accentText").toString(), appearance.accentText);
        }
        return appearance;
    }

    /** The --editor process's argument: "dark|light,#accent,#accentText". */
    static PluginWindowAppearance fromArgument(const juce::String& argument)
    {
        PluginWindowAppearance appearance;
        juce::StringArray parts;
        parts.addTokens(argument, ",", {});
        if (parts.size() >= 1) appearance.light = parts[0].trim() == "light";
        if (parts.size() >= 2) appearance.accent = parseHex(parts[1], appearance.accent);
        if (parts.size() >= 3) appearance.accentText = parseHex(parts[2], appearance.accentText);
        return appearance;
    }

    /** The window behind the plugin's editor (and the "no editor" note). */
    juce::Colour contentBackground() const { return light ? juce::Colour(0xffe9f0f1) : juce::Colour(0xff080d10); }
    /** Title and note text: the player's primary ink. */
    juce::Colour ink() const { return light ? juce::Colour(0xff0e1c21) : juce::Colour(0xffdce8ed); }
};

class PluginFrameButton final : public juce::Button {
public:
    explicit PluginFrameButton(int type) : Button(type == juce::DocumentWindow::closeButton ? "Close" : "Always on top"), close(type == juce::DocumentWindow::closeButton) {}
    void paintButton(juce::Graphics& g, bool over, bool down) override;
private:
    bool close;
};

class PluginWindowLookAndFeel final : public juce::LookAndFeel_V4 {
public:
    PluginWindowLookAndFeel() { setAppearance({}); }
    const PluginWindowAppearance& appearance() const { return current; }
    /** Only the colours change; the caller repaints (no LookAndFeel change, no new peer). */
    void setAppearance(const PluginWindowAppearance& next)
    {
        current = next;
        setColour(juce::ResizableWindow::backgroundColourId, current.light ? juce::Colour(0xffe9f0f1) : juce::Colour(0xff101b20));
        setColour(juce::Label::textColourId, current.ink());
    }
    juce::Button* createDocumentWindowButton(int type) override {return new PluginFrameButton(type);}
    void positionDocumentWindowButtons(juce::DocumentWindow&,int x,int y,int w,int h,juce::Button* pin,juce::Button* maximise,juce::Button* close,bool) override {
        const int buttonWidth=36;
        if(close) close->setBounds(x+w-buttonWidth,y,buttonWidth,h);
        if(pin) pin->setBounds(x+w-buttonWidth*2,y,buttonWidth,h);
        if(maximise) maximise->setVisible(false);
    }
    void drawDocumentWindowTitleBar(juce::DocumentWindow& window,juce::Graphics& g,int w,int h,int,int,const juce::Image*,bool active) override {
        const auto& a = current;
        const auto top = a.light ? juce::Colour(active ? 0xfff4f9fa : 0xffeaf1f2) : juce::Colour(active ? 0xff26363d : 0xff202c32);
        const auto bottom = a.light ? juce::Colour(0xffe3ecee) : juce::Colour(0xff111c22);
        g.setGradientFill(juce::ColourGradient(top,0,0,bottom,0,static_cast<float>(h),false));
        g.fillAll();
        // The theme accent washes in from the left, as the player's own bars do.
        g.setGradientFill(juce::ColourGradient(a.accent.withAlpha(a.light ? .18f : .24f),0,0,a.accent.withAlpha(0.0f),static_cast<float>(w)*.6f,0,false));
        g.fillAll();
        g.setColour(juce::Colour(a.light ? 0x80ffffffu : 0x22dceef4u));g.drawHorizontalLine(0,0,static_cast<float>(w));
        g.setColour(juce::Colour(a.light ? 0x1a0e1c21u : 0x14000000u));g.drawHorizontalLine(h-1,0,static_cast<float>(w));
        g.setColour(a.accentText);g.fillRoundedRectangle(12,h*.5f-4,2,8,1);
        g.setColour(a.ink());g.setFont(juce::FontOptions(13.0f));
        g.drawText(window.getName(),22,0,juce::jmax(0,w-100),h,juce::Justification::centredLeft,true);
    }
private:
    PluginWindowAppearance current;
};

inline void PluginFrameButton::paintButton(juce::Graphics& g, bool over, bool down) {
    auto* window = findParentComponentOfClass<juce::DocumentWindow>();
    const auto* look = window != nullptr ? dynamic_cast<PluginWindowLookAndFeel*>(&window->getLookAndFeel()) : nullptr;
    const auto a = look != nullptr ? look->appearance() : PluginWindowAppearance {};
    const bool pinned = !close && window && window->isAlwaysOnTop();
    auto bounds = getLocalBounds().toFloat().reduced(4.0f, 5.0f);
    if (over || pinned) {
        g.setColour(close ? juce::Colour(0xffa83d52) : pinned ? a.accent.withAlpha(.19f) : juce::Colour(a.light ? 0x140e1c21u : 0x18ffffffu));
        g.fillRoundedRectangle(bounds, 5.0f);
    }
    const auto idle = juce::Colour(a.light ? 0xff4f6970u : 0xffa2b5bcu);
    const auto hover = close ? juce::Colour(a.light ? 0xffffffffu : 0xffeef7fau) : juce::Colour(a.light ? 0xff0e1c21u : 0xffeef7fau);
    g.setColour(pinned ? a.accentText : over ? hover : idle);
    const float x = getWidth() * .5f, y = getHeight() * .5f;
    if (close) {
        g.drawLine(x-3.5f,y-3.5f,x+3.5f,y+3.5f,1.3f);
        g.drawLine(x+3.5f,y-3.5f,x-3.5f,y+3.5f,1.3f);
    } else {
        juce::Path pin;
        pin.startNewSubPath(x-3,y-5); pin.lineTo(x+3,y-5);
        pin.lineTo(x+2,y); pin.lineTo(x+4,y+2);
        pin.lineTo(x-4,y+2); pin.lineTo(x-2,y); pin.closeSubPath();
        g.strokePath(pin,juce::PathStrokeType(1.2f));
        g.drawLine(x,y+2,x,y+6,1.2f);
    }
    if (down) {g.setColour(juce::Colour(0x18000000));g.fillRoundedRectangle(bounds,5);}
}

/** Repaints a plugin window in a new appearance: colours only, the window and the plugin's editor stay as they are. */
inline void applyPluginWindowAppearance(juce::DocumentWindow& window, PluginWindowLookAndFeel& look, const PluginWindowAppearance& appearance) {
    look.setAppearance(appearance);
    window.setBackgroundColour(appearance.contentBackground());
    if (auto* note = dynamic_cast<juce::Label*>(window.getContentComponent())) note->setColour(juce::Label::textColourId, appearance.ink());
    window.repaint();
}

inline void configurePluginPin(juce::DocumentWindow& window) {
    if(auto* button=window.getMinimiseButton()) {
        button->setTooltip("Always on top");

    }
    if(auto* button=window.getCloseButton()) button->setTooltip("Close plugin window");
}
