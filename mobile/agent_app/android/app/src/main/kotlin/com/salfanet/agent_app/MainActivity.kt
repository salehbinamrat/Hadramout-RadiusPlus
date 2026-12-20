package com.salfanet.agent_app

import com.salfanet.print.VoucherPrinter
import io.flutter.embedding.android.FlutterActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.MethodChannel

class MainActivity : FlutterActivity() {
    private var printer: VoucherPrinter? = null
    private var localPrinter: LocalPrinter? = null

    override fun cleanUpFlutterEngine(flutterEngine: FlutterEngine) {
        printer?.dispose()
        localPrinter?.dispose()
        localPrinter = null
        printer = null
        super.cleanUpFlutterEngine(flutterEngine)
    }

    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)
        printer = VoucherPrinter(this, flutterEngine.dartExecutor.binaryMessenger)
        localPrinter = LocalPrinter(this, flutterEngine.dartExecutor.binaryMessenger)
        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, AppUpdater.NAME).setMethodCallHandler(AppUpdater(this))
    }
}
