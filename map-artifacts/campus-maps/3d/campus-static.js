(() => { const app=window.bluemap; if(!app)return; app.playerMarkerManager?.setAutoUpdateInterval(0); app.markerFileManager?.setAutoUpdateInterval(0); })();
