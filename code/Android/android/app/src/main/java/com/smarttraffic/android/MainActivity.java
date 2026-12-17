package com.smarttraffic.android;

import com.getcapacitor.BridgeActivity;
import android.os.Bundle;
import androidx.activity.OnBackPressedCallback;

public class MainActivity extends BridgeActivity {
    private CameraWebViewClient cameras;
    @Override public void onCreate(Bundle state) {
        registerPlugin(TrafficCameraPlugin.class);
        super.onCreate(state);
        cameras = new CameraWebViewClient(getBridge());
        getBridge().setWebViewClient(cameras);
        // Web dialogs/drawers consume Back before workspace history or activity exit.
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            private boolean pending;
            @Override public void handleOnBackPressed() {
                if (pending) return;
                pending = true;
                getBridge().getWebView().evaluateJavascript("!window.dispatchEvent(new Event('traffic-back', {cancelable:true}))", handled -> {
                    pending = false;
                    if (!"true".equals(handled)) {
                        setEnabled(false);
                        getOnBackPressedDispatcher().onBackPressed();
                        setEnabled(true);
                    }
                });
            }
        });
    }
    public void setCameraBackend(String origin) { if (cameras != null) cameras.setBackend(origin); }
    public void stopCameraMedia() { if (cameras != null) cameras.cancelCameras(); }
    @Override public void onPause() {
        if (cameras != null) cameras.cancelAll();
        if (getBridge() != null) { getBridge().triggerWindowJSEvent("traffic-camera-paused"); getBridge().triggerWindowJSEvent("traffic-ai-paused"); }
        super.onPause();
    }
    @Override public void onDestroy() {
        if (cameras != null) cameras.cancelAll();
        super.onDestroy();
    }
}
