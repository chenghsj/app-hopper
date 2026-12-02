# App Hopper

App Hopper finds running applications, windows and browser tabs on macOS.

## Language

**Application search**:
The root App Hopper list of running applications, windows and browser tabs, together with its query, arrangement and selected target.

**Application search snapshot**:
The observations about running applications, windows and browser tabs shown together by application search. A visible snapshot may still be receiving observations; a completed snapshot has finished gathering them.

**App window evidence**:
The available observations about an application's windows, including their source, target identity and whether their state is known.

**Browser snapshot**:
The browser windows, tabs and counts associated with one observation of that browser's native windows.

**Browser Space**:
A named group of tabs in Search or Zen. App Hopper can use the Space name to find tabs. The **By Space** arrangement in the main list groups apps by macOS desktop.

**Companion**:
The optional browser extension shared by Firefox and Zen that supplies live background tab information.

**Companion release**:
A versioned companion package with a download location and checksum pinned by App Hopper.

**Native helper**:
A bundled executable built from App Hopper's Swift sources, or its locally compiled equivalent in a source checkout.

**Native browser**:
A browser whose windows and tabs App Hopper reads and focuses through macOS Accessibility, including Chromium and WebKit browsers.

**Retained tab reference**:
A reference to a particular tab in a running native helper session; it expires when that session ends.
