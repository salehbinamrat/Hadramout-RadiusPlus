import 'package:flutter/material.dart';
import 'package:printing/printing.dart';
import 'package:salfanet_shared_ui/salfanet_shared_ui.dart' show PrivateTicketFiles;

import '../../core/api/api_client.dart';

/// Thumbnails for a ticket's uploaded photos/PDFs. Paths are server-relative
/// (/uploads/tickets/...), so they are resolved against the configured server.
class TicketAttachments extends StatelessWidget {
  const TicketAttachments({super.key, required this.paths, this.showLabel = true});
  final List<String> paths;

  /// The "Lampiran (n)" heading. Inside a chat bubble the thumbnails speak for themselves.
  final bool showLabel;


  @override
  Widget build(BuildContext context) {
    if (paths.isEmpty) return const SizedBox.shrink();
    return Padding(
      padding: EdgeInsets.only(top: showLabel ? 10 : 6),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          if (showLabel) ...[
            Text('المرفقات (${paths.length})', style: Theme.of(context).textTheme.bodySmall),
            const SizedBox(height: 6),
          ],
          PrivateTicketFiles(
            paths: paths,
            session: ApiClient.instance.uploads,
            pdfBuilder: (bytes) => PdfPreview(
              build: (_) async => bytes,
              useActions: false,
              allowPrinting: false,
              allowSharing: false,
            ),
          ),
        ],
      ),
    );
  }
}
