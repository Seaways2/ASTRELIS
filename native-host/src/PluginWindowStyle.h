#pragma once
#include <juce_gui_basics/juce_gui_basics.h>

/**
 * The player's appearance, as the plugin windows draw it (2.18.41): dark or
 * light, the theme accent and the accent the player made readable on its own
 * surface. Since 2.18.43 the title bar is the theme accent, flat (no gradient),
 * with its text and buttons in dark ink or white, whichever reads better;
 * dark/light sets the window behind the editor. accentText is still parsed
 * (the protocol carries it) but no longer drawn.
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
    /** Note text: the player's primary ink. */
    juce::Colour ink() const { return light ? juce::Colour(0xff0e1c21) : juce::Colour(0xffdce8ed); }

    /** The title bar: the theme accent itself, flat, focused or not (2.18.43). */
    juce::Colour titleBar() const { return accent; }

    /** WCAG relative luminance and contrast ratio. */
    static double luminance(juce::Colour colour)
    {
        const auto channel = [](juce::uint8 value) {
            const double c = value / 255.0;
            return c <= .04045 ? c / 12.92 : std::pow((c + .055) / 1.055, 2.4);
        };
        return .2126 * channel(colour.getRed()) + .7152 * channel(colour.getGreen()) + .0722 * channel(colour.getBlue());
    }
    static double contrast(juce::Colour a, juce::Colour b)
    {
        const double x = luminance(a), y = luminance(b);
        return (juce::jmax(x, y) + .05) / (juce::jmin(x, y) + .05);
    }
    /** Text and icons on a fill: near-black or white, whichever reads better (at least ~4.5:1 on any colour). */
    static juce::Colour inkOn(juce::Colour fill)
    {
        const juce::Colour dark(0xff071014);
        return contrast(fill, dark) >= contrast(fill, juce::Colours::white) ? dark : juce::Colours::white;
    }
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
    // JUCE's last argument is drawTitleTextOnLeft, not the window's focus.
    void drawDocumentWindowTitleBar(juce::DocumentWindow& window,juce::Graphics& g,int w,int h,int,int,const juce::Image*,bool) override {
        // One flat colour, the player's theme accent (the user did not want a gradient).
        const auto fill = current.titleBar();
        g.fillAll(fill);
        g.setColour(juce::Colour(0x1f000000u));g.drawHorizontalLine(h-1,0,static_cast<float>(w));
        g.setColour(PluginWindowAppearance::inkOn(fill));g.setFont(juce::FontOptions(13.0f));
        g.drawText(window.getName(),14,0,juce::jmax(0,w-92),h,juce::Justification::centredLeft,true);
    }
private:
    PluginWindowAppearance current;
};

inline void PluginFrameButton::paintButton(juce::Graphics& g, bool over, bool down) {
    auto* window = findParentComponentOfClass<juce::DocumentWindow>();
    const auto* look = window != nullptr ? dynamic_cast<PluginWindowLookAndFeel*>(&window->getLookAndFeel()) : nullptr;
    const auto a = look != nullptr ? look->appearance() : PluginWindowAppearance {};
    const bool pinned = !close && window && window->isAlwaysOnTop();
    // The buttons sit on the flat accent title bar: marks in its ink, a pressed-in wash for hover and pinned.
    const auto fill = a.titleBar();
    const auto ink = PluginWindowAppearance::inkOn(fill);
    // Close hover is red, unless the theme itself is a red the hover would vanish into.
    const juce::Colour closeRed(0xffc42b45);
    const bool redClose = close && over && PluginWindowAppearance::contrast(closeRed, fill) >= 1.5;
    auto bounds = getLocalBounds().toFloat().reduced(4.0f, 5.0f);
    if (over || pinned) {
        g.setColour(redClose ? closeRed : ink.withAlpha(pinned ? (over ? .34f : .26f) : .16f));
        g.fillRoundedRectangle(bounds, 5.0f);
    }
    g.setColour(redClose ? juce::Colours::white : ink.withAlpha(pinned || over ? 1.0f : .85f));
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
