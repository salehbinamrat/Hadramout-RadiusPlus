/// Never automatically replay a write. A failed write may have printed part
/// of a card. Keep only the current card in memory at the transport boundary.
Future<void> deliverThermal({
  required Stream<List<int>> cards,
  required Future<void> Function() confirm,
  required Future<void> Function(List<int>) send,
  required void Function(int) progress,
}) async {
  var sent = 0;
  await for (final bytes in cards) {
    if (bytes.isEmpty) throw const FormatException();
    if (sent % 10 == 0) await confirm();
    await send(bytes);
    progress(++sent);
  }
  if (sent == 0) throw const FormatException();
}
