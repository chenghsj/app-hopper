# App Hopper glossary

| Term                        | Meaning                                                                                                   |
| --------------------------- | --------------------------------------------------------------------------------------------------------- |
| Application search          | The main Raycast list of running apps, windows and browser tabs.                                          |
| Application search snapshot | The apps, windows and tabs gathered during one refresh. The list can show partial results while loading.  |
| App window evidence         | What App Hopper knows about an app’s windows, their source and identity.                                  |
| Browser snapshot            | A browser’s windows, tabs and counts for one observation of its native windows.                           |
| Browser Space               | A named group of tabs in Search or Zen. The main list’s **By Space** option groups apps by macOS desktop. |
| Search preview              | A read-only list of previously observed Search tabs, shown while a live list is loading.                  |
| Search companion            | The optional unpacked extension that supplies live public tabs in the current Search **Browser Space**.   |
| Selected target             | The app, window or tab selected in **Application search**, independent of its position in the list.       |
| Verified focus              | The **Companion** and macOS identify the same focused window and process across one scan.                 |
| Companion setup             | The actions for connecting, updating or repairing a browser’s companion and local helper.                 |
| Companion                   | The optional Firefox/Zen add-on that supplies live tab URLs.                                              |
| Companion release           | A versioned XPI for Firefox and Zen or ZIP for Search, with a published URL and SHA-256 checksum.         |
| Native helper               | The executable Raycast builds from App Hopper’s Swift sources.                                            |
| Native browser              | A browser whose tabs App Hopper reads and selects through macOS Accessibility.                            |
| Retained tab reference      | A tab identity valid for the lifetime of a native helper session.                                         |
