# Yoshida Courier

See unread mail and Slack notifications in one toolbar badge. Yoshida Courier reads the Gmail, Slack and Proton Mail tabs you already have open in Chromium 106+. No extra login or API keys needed.

| Unread overview | Gmail filters |
| --- | --- |
| ![Light theme showing 55 unread, Gmail conversations and shortcuts to open tabs](images/popup-light_generated.png) | ![Dark theme with checkboxes for Gmail accounts and conversation categories](images/settings_generated.png) |

## Install

1. Choose **Code → Download ZIP** on GitHub and unzip the archive.
2. Open `chrome://extensions` and turn on **Developer mode**.
3. Click **Load unpacked** and select the `extension/` folder inside the extracted repository.
4. Pin **Yoshida Courier** and keep the tabs you want to monitor open.

After updating the files, click **Reload** once on Yoshida Courier in `chrome://extensions`.

## Using the popup

Click the toolbar icon to see each inbox or workspace and jump to its tab. Duplicate tabs count once. **Partial total** means some counts were unavailable.

For Gmail, the popup lists unread conversations visible in your current inbox or category. Click a subject to open it, or choose **Mark read** without switching tabs.

Use the gear to choose which Gmail accounts count toward the total. Category filters only change the conversation list.

## Privacy

Yoshida Courier only accesses `mail.google.com`, `app.slack.com` and `mail.proton.me`. It makes no network requests of its own. Gmail handles conversation actions. The extension saves only category preferences and hashes of excluded email addresses locally.

## Acknowledgements

Yoshida is the half-elf postal worker in *The Dragon, the Hero, and the Courier* (竜と勇者と配達人), written and illustrated by **Gregorius Yamada**. The popup features a colored version of Yamada’s drawing.

I chose Yoshida as the theme for this project because I love the manga and it felt natural for an extension that tells you when you have unread mail and messages.

I recommend the manga for its blend of adventure and slice-of-life storytelling, its rich worldbuilding, and Yamada’s writing on medieval history.

## License

The [MIT License](LICENSE) covers the source code only. Yoshida, the original manga artwork and the colored adaptation are excluded. This is an unofficial fan project.
