# Walk Tracker

Free iPhone home-screen web app that records a walk: distance, time, pace and route.
Walks are stored only on the phone.

## Install
Host this folder on any HTTPS site (for example GitHub Pages), open the address in
Safari, tap Share, then **Add to Home Screen**. Allow location when asked.

## 5-minute position log
Separate from walks: while the app is open on screen, it saves your position every 5 minutes in
every mode (idle, walking, paused, viewing a walk, pocket lock). Tap **Log** under the status line to
see the points, turn logging off, share a CSV or GPX file, or clear it. Points stay on the phone.
The screen is kept awake while logging is on, because iOS stops web apps when the screen locks.

## Limit
iOS stops GPS for web apps when the screen locks or another app is in front.
Keep the app on screen while walking; **Pocket lock** darkens it and blocks stray touches.

## Test
    node --test test/*.test.js
