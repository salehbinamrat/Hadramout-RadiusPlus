package com.salfanet.agent_app

import android.app.Activity
import android.app.PendingIntent
import android.content.*
import android.hardware.usb.*
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import androidx.core.content.ContextCompat
import io.flutter.plugin.common.BinaryMessenger
import io.flutter.plugin.common.MethodCall
import io.flutter.plugin.common.MethodChannel
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.Socket
import java.util.UUID
import java.util.concurrent.Executors

/** One selected ESC/POS device per job. No automatic retry after a partial write. */
class LocalPrinter(private val activity: Activity, messenger: BinaryMessenger) : MethodChannel.MethodCallHandler {
    private val channel = MethodChannel(messenger, "radiusplus/agent/printer")
    private val usb = activity.getSystemService(Context.USB_SERVICE) as? UsbManager
    private val worker = Executors.newSingleThreadExecutor()
    private val main = Handler(Looper.getMainLooper())
    private var pending: BroadcastReceiver? = null
    private var connection: UsbDeviceConnection? = null
    private var endpoint: UsbEndpoint? = null
    @Volatile private var socket: Socket? = null
    @Volatile private var disposed = false

    init { channel.setMethodCallHandler(this) }

    private fun port(device: UsbDevice): Pair<UsbInterface, UsbEndpoint>? {
        for (i in 0 until device.interfaceCount) {
            val iface = device.getInterface(i)
            if (iface.interfaceClass != UsbConstants.USB_CLASS_PRINTER) continue
            for (j in 0 until iface.endpointCount) {
                val ep = iface.getEndpoint(j)
                if (ep.direction == UsbConstants.USB_DIR_OUT && ep.type == UsbConstants.USB_ENDPOINT_XFER_BULK)
                    return iface to ep
            }
        }
        return null
    }

    private fun printers() = usb?.deviceList?.values.orEmpty().filter { port(it) != null }
        .associateBy { "${it.vendorId}:${it.productId}:${it.deviceId}" }

    override fun onMethodCall(call: MethodCall, result: MethodChannel.Result) {
        try {
            when (call.method) {
                "sharePdf" -> {
                    VoucherShareProvider.share(activity, call.arguments as ByteArray)
                    result.success(null)
                }
                "forgetPdf" -> {
                    VoucherShareProvider.clear(activity)
                    result.success(null)
                }
                "pair" -> {
                    activity.startActivity(Intent(Settings.ACTION_BLUETOOTH_SETTINGS))
                    result.success(null)
                }
                "list" -> result.success(printers().keys.toList())
                "usb" -> {
                    val key = requireNotNull(call.arguments as? String)
                    val device = requireNotNull(printers()[key])
                    val manager = requireNotNull(usb)
                    if (manager.hasPermission(device)) submit(result) { openUsb(key) }
                    else permission(manager, device, key, result)
                }
                "wifi" -> submit(result) { openWifi(call.arguments as String) }
                "write" -> submit(result) { write(call.arguments as ByteArray) }
                "close" -> submit(result) { close() }
                else -> result.notImplemented()
            }
        } catch (_: Exception) { result.error("unavailable", null, null) }
    }

    private fun permission(manager: UsbManager, device: UsbDevice, key: String, result: MethodChannel.Result) {
        check(pending == null)
        val action = activity.packageName + ".USB." + UUID.randomUUID()
        val receiver = object : BroadcastReceiver() {
            override fun onReceive(context: Context, intent: Intent) {
                if (intent.action != action || pending !== this) return
                unregister()
                // Never trust broadcast extras. Resolve the selected device and permission again.
                submit(result) { openUsb(key) }
            }
        }
        ContextCompat.registerReceiver(activity, receiver, IntentFilter(action), ContextCompat.RECEIVER_NOT_EXPORTED)
        pending = receiver
        main.postDelayed({
            if (pending === receiver) {
                unregister()
                result.error("timeout", null, null)
            }
        }, 45000)
        try {
            val intent = Intent(action).setPackage(activity.packageName)
            manager.requestPermission(device, PendingIntent.getBroadcast(activity, 0, intent,
                PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_ONE_SHOT))
        } catch (e: Exception) {
            unregister()
            throw e
        }
    }

    private fun unregister() {
        pending?.let { activity.unregisterReceiver(it) }
        pending = null
    }

    private fun submit(result: MethodChannel.Result, task: () -> Unit) {
        worker.execute {
            val success = try {
                check(!disposed)
                task()
                true
            } catch (_: Exception) {
                close()
                false
            }
            main.post { if (!disposed) result.success(success) }
        }
    }

    private fun openUsb(key: String) {
        close()
        val manager = requireNotNull(usb)
        val device = requireNotNull(printers()[key])
        check(manager.hasPermission(device))
        val (iface, ep) = requireNotNull(port(device))
        val link = requireNotNull(manager.openDevice(device))
        connection = link
        check(link.claimInterface(iface, false))
        endpoint = ep
    }

    private fun openWifi(host: String) {
        close()
        check(Build.VERSION.SDK_INT >= 23)
        val parts = host.split('.')
        require(parts.size == 4 && parts.all { it.toInt() in 0..255 && it.toInt().toString() == it })
        val ip = InetAddress.getByAddress(parts.map { it.toInt().toByte() }.toByteArray())
        require(ip.isSiteLocalAddress)
        val cm = activity.getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
        val network = requireNotNull(cm.activeNetwork)
        val capabilities = requireNotNull(cm.getNetworkCapabilities(network))
        check(capabilities.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) &&
            capabilities.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_VPN))
        val target = java.nio.ByteBuffer.wrap(ip.address).int
        check(cm.getLinkProperties(network)?.linkAddresses?.any { local ->
            if (local.address.address.size != 4 || local.prefixLength !in 1..30) return@any false
            val here = java.nio.ByteBuffer.wrap(local.address.address).int
            val mask = -1 shl (32 - local.prefixLength)
            (target and mask) == (here and mask) && target != here &&
                (target and mask.inv()) != 0 && (target or mask) != -1
        } == true)
        val link = network.socketFactory.createSocket()
        socket = link
        link.connect(InetSocketAddress(ip, 9100), 6000)
    }

    private fun write(data: ByteArray) {
        check(data.isNotEmpty() && data.size <= 2 * 1024 * 1024)
        val link = socket
        if (link != null) {
            val timeout = Runnable { runCatching { link.close() } }
            main.postDelayed(timeout, 20000)
            try {
                link.getOutputStream().apply { write(data); flush() }
            } finally { main.removeCallbacks(timeout) }
            return
        }
        val out = requireNotNull(endpoint)
        val usbLink = requireNotNull(connection)
        var offset = 0
        while (offset < data.size) {
            check(!disposed)
            val size = minOf(16384, data.size - offset)
            val count = usbLink.bulkTransfer(out, data, offset, size, 8000)
            check(count in 1..size)
            offset += count
        }
    }

    private fun close() {
        runCatching { socket?.close() }
        socket = null
        connection?.close()
        connection = null
        endpoint = null
    }

    fun dispose() {
        disposed = true
        channel.setMethodCallHandler(null)
        unregister()
        main.removeCallbacksAndMessages(null)
        runCatching { socket?.close() }
        worker.execute { close() }
        worker.shutdown()
    }
}
