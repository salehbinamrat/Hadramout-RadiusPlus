import 'package:flutter/material.dart';
import 'package:salfanet_shared_ui/salfanet_shared_ui.dart';
import '../../core/api/api_client.dart';
class ServerSettingsScreen extends StatelessWidget {
  const ServerSettingsScreen({super.key});
  @override
  Widget build(BuildContext context) => HadramoutServerSetup(role: 'technician', currentOrigin: ApiClient.instance.baseUrl,
      pairedEndpoint: ApiClient.instance.pairedEndpoint, onSave: ApiClient.instance.setBaseUrl);
}
