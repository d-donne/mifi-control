package expo.modules.mifiwatch

import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL

private const val TIMEOUT_MS = 4_000

/** The Wi-Fi network whose router is the MiFi, so no other network is ever asked. */
internal fun findMifi(context: Context, baseUrl: String): Network? {
  val connectivity = context.getSystemService(ConnectivityManager::class.java)
  val host = URL(baseUrl).host
  // Not activeNetwork: without internet on the MiFi, that's the phone's mobile data.
  @Suppress("DEPRECATION")
  return connectivity.allNetworks.firstOrNull { network ->
    val wifi = connectivity.getNetworkCapabilities(network)
      ?.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) == true
    wifi && connectivity.getLinkProperties(network)?.routes.orEmpty().any {
      it.gateway != null && it.gateway == resolve(network, host)
    }
  }
}

private fun resolve(network: Network, host: String) = try {
  network.getByName(host)
} catch (_: IOException) {
  null
}

/** `sms-count` answers without a sign-in, so this never disturbs the MiFi's one session. */
internal fun readSmsCounts(network: Network, baseUrl: String): SmsCounts? {
  val url = URL("${baseUrl.trimEnd('/')}/api/sms/sms-count")
  val connection = network.openConnection(url) as HttpURLConnection
  connection.connectTimeout = TIMEOUT_MS
  connection.readTimeout = TIMEOUT_MS
  return try {
    val body = connection.inputStream.bufferedReader().use { it.readText() }
    val unread = field(body, "LocalUnread")
    val inbox = field(body, "LocalInbox")
    if (unread == null || inbox == null) null else SmsCounts(unread, inbox)
  } catch (_: IOException) {
    null
  } finally {
    connection.disconnect()
  }
}

private fun field(body: String, name: String): Int? =
  Regex("<$name>(\\d+)</$name>").find(body)?.groupValues?.get(1)?.toIntOrNull()
