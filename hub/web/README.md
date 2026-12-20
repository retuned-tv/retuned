# [re]tuned TV web UI

The 1920x1080, D-pad-only home screen the Android app shows. Built with Vite + TypeScript and served by the hub (the Docker build does this for you).

Develop against a running hub:

```
npm ci
RETUNED_HUB=http://192.168.1.10:4600 npm run dev
```
