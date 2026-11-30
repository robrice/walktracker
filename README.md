# Walk Tracker

Free iPhone home-screen web app that records a walk: distance, time, pace and route.
Walks are stored only on the phone.

## Install
Host this folder on any HTTPS site (for example GitHub Pages), open the address in
Safari, tap Share, then **Add to Home Screen**. Allow location when asked.

## Limit
iOS stops GPS for web apps when the screen locks or another app is in front.
Keep the app on screen while walking; **Pocket lock** darkens it and blocks stray touches.

## Test
    node --test test/*.test.js
