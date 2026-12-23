# NanoKVM Remote

An iPhone app for controlling a computer through a [Sipeed NanoKVM](https://github.com/sipeed/NanoKVM), including one behind a proxy with mTLS and a sign-in page such as Pangolin with Pocket ID.

## Install

1. Download [NanoKVM-Remote-unsigned.ipa](https://github.com/lanadelslayo/Nanokvm-remote/releases/latest/download/NanoKVM-Remote-unsigned.ipa).
2. Sign and install it with your own certificate and provisioning profile. The app ID is `com.lanadelslayo.nanokvmremote`; your signing tool can change it to match your profile.
3. In the app, enter your NanoKVM's address. If your proxy uses mTLS, add your client certificate as a `.p12` file.

If iOS rejects the password of a `.p12` that you know is right, export it again with `openssl pkcs12 -export -legacy …`.

Passkeys may not work inside the app, because iOS limits them to websites the app is registered with. In Safari, create a login code in your Pocket ID account and use that instead.

## Controls

| Gesture | Trackpad | Direct touch |
|---|---|---|
| Drag | Move the pointer | Drag with the left button |
| Tap | Left click | Left click there |
| Two-finger tap | Right click | Right click there |
| Hold | Hold the left button, then drag | Right click there |
| Two-finger drag | Scroll | Scroll, or pan when zoomed in |
| Pinch | Zoom | Zoom |
| Three-finger tap | Show or hide the keyboard | Show or hide the keyboard |

Use **Trackpad for BIOS** if the pointer does not move in a BIOS or boot menu. Set **Remote keyboard** to the layout the remote computer uses.

## How it works

- `App.tsx`, `src/`: the connection screen and the web view.
- `modules/client-cert/`: keeps the client certificate in the Keychain and gives it to the web view.
- `console/`: the touch console. The app injects it into the NanoKVM's address after sign-in, in place of the normal page, so it uses the same cookies and certificate.
- `mock/`: a pretend NanoKVM for testing.

## Develop

```sh
npm ci
npm run typecheck
npm run build:console   # after changing console/
npm test                # needs Playwright with Chromium
npm run mock            # a pretend NanoKVM on port 8080
```

Expo Go cannot run this app because of the certificate module.
