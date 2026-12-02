package in.bluechat.app;

import android.Manifest;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;

import androidx.annotation.NonNull;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import com.google.android.gms.common.api.ApiException;
import com.google.android.gms.nearby.Nearby;
import com.google.android.gms.nearby.connection.AdvertisingOptions;
import com.google.android.gms.nearby.connection.ConnectionInfo;
import com.google.android.gms.nearby.connection.ConnectionLifecycleCallback;
import com.google.android.gms.nearby.connection.ConnectionResolution;
import com.google.android.gms.nearby.connection.ConnectionsClient;
import com.google.android.gms.nearby.connection.ConnectionsStatusCodes;
import com.google.android.gms.nearby.connection.DiscoveredEndpointInfo;
import com.google.android.gms.nearby.connection.DiscoveryOptions;
import com.google.android.gms.nearby.connection.EndpointDiscoveryCallback;
import com.google.android.gms.nearby.connection.Payload;
import com.google.android.gms.nearby.connection.PayloadCallback;
import com.google.android.gms.nearby.connection.PayloadTransferUpdate;
import com.google.android.gms.nearby.connection.Strategy;

import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * BlueChat radio: every phone advertises AND discovers, so any two phones in range connect to each other
 * (Google Nearby Connections, P2P_CLUSTER = many-to-many). Connections are accepted automatically on purpose:
 * trust is decided one layer up, where every message carries a server-issued certificate and a signature.
 *
 * JavaScript sees four things: start/stop, send(data, to?), and the events peerUp, peerDown and data.
 */
@CapacitorPlugin(
    name = "BlueChatMesh",
    permissions = {
        @Permission(alias = "ble", strings = {
            Manifest.permission.BLUETOOTH_ADVERTISE, Manifest.permission.BLUETOOTH_CONNECT, Manifest.permission.BLUETOOTH_SCAN }),
        @Permission(alias = "wifi", strings = { Manifest.permission.NEARBY_WIFI_DEVICES }),
        @Permission(alias = "loc", strings = { Manifest.permission.ACCESS_FINE_LOCATION })
    }
)
public class BlueChatMeshPlugin extends Plugin {
    private static final String TAG = "BlueChatMesh";
    private static final String SERVICE_ID = "in.bluechat.mesh.v1";
    private static final Strategy STRATEGY = Strategy.P2P_CLUSTER;

    private final Handler main = new Handler(Looper.getMainLooper());
    private ConnectionsClient client;
    private String localName = "";
    private boolean running = false;

    /** endpointId values of phones we are connected to. */
    private final Set<String> connected = new HashSet<>();
    /** endpointIds with a connection request in flight. */
    private final Set<String> pending = new HashSet<>();
    /** endpointId -> the other phone's advertised name (its BlueChat user id). */
    private final Map<String, String> names = new HashMap<>();

    // ------------------------------------------------------------------ permissions
    /** Which permission groups this Android version needs. */
    private List<String> neededAliases() {
        List<String> a = new ArrayList<>();
        if (Build.VERSION.SDK_INT >= 31) a.add("ble");
        if (Build.VERSION.SDK_INT >= 33) a.add("wifi");
        if (Build.VERSION.SDK_INT <= 31) a.add("loc");
        return a;
    }

    private boolean allGranted() {
        for (String alias : neededAliases()) {
            if (getPermissionState(alias) != PermissionState.GRANTED) return false;
        }
        return true;
    }

    @PluginMethod
    public void hasPermissions(PluginCall call) {
        JSObject r = new JSObject();
        r.put("granted", allGranted());
        call.resolve(r);
    }

    @PluginMethod
    public void ensurePermissions(PluginCall call) {
        if (allGranted()) {
            hasPermissions(call);
            return;
        }
        List<String> missing = new ArrayList<>();
        for (String alias : neededAliases()) {
            if (getPermissionState(alias) != PermissionState.GRANTED) missing.add(alias);
        }
        requestPermissionForAliases(missing.toArray(new String[0]), call, "permissionsResult");
    }

    @PermissionCallback
    private void permissionsResult(PluginCall call) {
        hasPermissions(call);
    }

    // ------------------------------------------------------------------ start / stop
    @PluginMethod
    public void start(PluginCall call) {
        String name = call.getString("name");
        if (name == null || name.isEmpty()) {
            call.reject("A name is required");
            return;
        }
        if (!allGranted()) {
            call.reject("Nearby permissions are missing");
            return;
        }
        if (running) {
            call.resolve(started(true));
            return;
        }
        localName = name;
        client = Nearby.getConnectionsClient(getContext());
        running = true;
        startAdvertising();
        startDiscovery();
        call.resolve(started(true));
    }

    private JSObject started(boolean ok) {
        JSObject r = new JSObject();
        r.put("started", ok);
        return r;
    }

    private void startAdvertising() {
        AdvertisingOptions options = new AdvertisingOptions.Builder().setStrategy(STRATEGY).build();
        client.startAdvertising(localName, SERVICE_ID, lifecycle, options)
            .addOnFailureListener(e -> {
                if (isStatus(e, ConnectionsStatusCodes.STATUS_ALREADY_ADVERTISING)) return;
                Log.w(TAG, "advertising failed: " + e);
                retryLater(this::startAdvertising);
            });
    }

    private void startDiscovery() {
        DiscoveryOptions options = new DiscoveryOptions.Builder().setStrategy(STRATEGY).build();
        client.startDiscovery(SERVICE_ID, discovery, options)
            .addOnFailureListener(e -> {
                if (isStatus(e, ConnectionsStatusCodes.STATUS_ALREADY_DISCOVERING)) return;
                Log.w(TAG, "discovery failed: " + e);
                retryLater(this::startDiscovery);
            });
    }

    private void retryLater(Runnable r) {
        main.postDelayed(() -> { if (running) r.run(); }, 4000);
    }

    private static boolean isStatus(Exception e, int code) {
        return e instanceof ApiException && ((ApiException) e).getStatusCode() == code;
    }

    @PluginMethod
    public void stop(PluginCall call) {
        shutdown();
        call.resolve();
    }

    @Override
    protected void handleOnDestroy() {
        shutdown();
        super.handleOnDestroy();
    }

    private void shutdown() {
        running = false;
        main.removeCallbacksAndMessages(null);
        if (client != null) {
            client.stopAdvertising();
            client.stopDiscovery();
            client.stopAllEndpoints();
        }
        connected.clear();
        pending.clear();
        names.clear();
    }

    // ------------------------------------------------------------------ discovery and connecting
    private final EndpointDiscoveryCallback discovery = new EndpointDiscoveryCallback() {
        @Override
        public void onEndpointFound(@NonNull String endpointId, @NonNull DiscoveredEndpointInfo info) {
            String remote = info.getEndpointName();
            names.put(endpointId, remote);
            if (connected.contains(endpointId) || pending.contains(endpointId)) return;
            // Both phones discover each other, so only one should call. The smaller name goes first;
            // the other waits a few seconds and calls only if nothing arrived (covers one-sided discovery).
            long delay = localName.compareTo(remote) < 0 ? 0 : 3500;
            main.postDelayed(() -> requestConnectionTo(endpointId), delay);
        }

        @Override
        public void onEndpointLost(@NonNull String endpointId) {
            names.remove(endpointId);
            pending.remove(endpointId);
        }
    };

    private void requestConnectionTo(String endpointId) {
        if (!running || connected.contains(endpointId) || pending.contains(endpointId) || !names.containsKey(endpointId)) return;
        pending.add(endpointId);
        client.requestConnection(localName, endpointId, lifecycle)
            .addOnFailureListener(e -> {
                pending.remove(endpointId);
                if (isStatus(e, ConnectionsStatusCodes.STATUS_ALREADY_CONNECTED_TO_ENDPOINT)) return;
                Log.w(TAG, "request failed: " + e);
                main.postDelayed(() -> requestConnectionTo(endpointId), 5000);
            });
    }

    private final ConnectionLifecycleCallback lifecycle = new ConnectionLifecycleCallback() {
        @Override
        public void onConnectionInitiated(@NonNull String endpointId, @NonNull ConnectionInfo info) {
            pending.add(endpointId);
            names.put(endpointId, info.getEndpointName());
            client.acceptConnection(endpointId, payloads);
        }

        @Override
        public void onConnectionResult(@NonNull String endpointId, @NonNull ConnectionResolution result) {
            pending.remove(endpointId);
            if (result.getStatus().isSuccess()) {
                connected.add(endpointId);
                JSObject o = new JSObject();
                o.put("id", endpointId);
                notifyListeners("peerUp", o);
            } else if (running && names.containsKey(endpointId)) {
                main.postDelayed(() -> requestConnectionTo(endpointId), 5000);
            }
        }

        @Override
        public void onDisconnected(@NonNull String endpointId) {
            pending.remove(endpointId);
            if (connected.remove(endpointId)) {
                JSObject o = new JSObject();
                o.put("id", endpointId);
                notifyListeners("peerDown", o);
            }
            if (running && names.containsKey(endpointId)) {
                main.postDelayed(() -> requestConnectionTo(endpointId), 4000);
            }
        }
    };

    // ------------------------------------------------------------------ data
    private final PayloadCallback payloads = new PayloadCallback() {
        @Override
        public void onPayloadReceived(@NonNull String endpointId, @NonNull Payload payload) {
            if (payload.getType() != Payload.Type.BYTES || payload.asBytes() == null) return;
            JSObject o = new JSObject();
            o.put("from", endpointId);
            o.put("data", new String(payload.asBytes(), StandardCharsets.UTF_8));
            notifyListeners("data", o);
        }

        @Override
        public void onPayloadTransferUpdate(@NonNull String endpointId, @NonNull PayloadTransferUpdate update) {
            // Messages are small byte payloads that arrive whole; nothing to track.
        }
    };

    @PluginMethod
    public void send(PluginCall call) {
        String data = call.getString("data");
        String to = call.getString("to");
        if (data == null) {
            call.reject("data is required");
            return;
        }
        if (client == null || !running) {
            call.reject("The radio is not running");
            return;
        }
        byte[] bytes = data.getBytes(StandardCharsets.UTF_8);
        if (bytes.length > ConnectionsClient.MAX_BYTES_DATA_SIZE) {
            call.reject("Message is too large to send");
            return;
        }
        if (to != null && !to.isEmpty()) {
            if (!connected.contains(to)) {
                call.reject("That phone is no longer in range");
                return;
            }
            client.sendPayload(to, Payload.fromBytes(bytes));
        } else if (!connected.isEmpty()) {
            client.sendPayload(new ArrayList<>(connected), Payload.fromBytes(bytes));
        }
        call.resolve();
    }

    @PluginMethod
    public void peers(PluginCall call) {
        JSArray list = new JSArray();
        for (String id : connected) list.put(id);
        JSObject r = new JSObject();
        r.put("peers", list);
        call.resolve(r);
    }
}
