package in.bluechat.app;

import android.os.Bundle;
import android.view.WindowManager;
import androidx.activity.EdgeToEdge;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        // Local plugins must be registered before super.onCreate().
        registerPlugin(BlueChatMeshPlugin.class);
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
        // The mesh only runs while the app is open, so keep the screen awake during a demo.
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
    }
}
