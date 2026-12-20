import 'package:agent_app/features/print/thermal_delivery.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('checks before handoff and renews approval after ten cards', () async {
    final events = <int>[];
    await deliverThermal(
      cards: Stream.fromIterable(List.generate(11, (i) => [i + 1])),
      confirm: () async { events.add(0); },
      send: (bytes) async { events.add(bytes.single); },
      progress: (count) => expect(events.last, count),
    );
    expect(events, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 0, 11]);
  });
  test('stops on an uncertain write without retries or false progress', () async {
    final sent = <int>[];
    final done = <int>[];
    await expectLater(deliverThermal(
      cards: Stream.fromIterable([[1], [2], [3]]),
      confirm: () async {},
      send: (bytes) async {
        sent.add(bytes.single);
        if (bytes.single == 2) throw StateError('disconnected');
      },
      progress: done.add,
    ), throwsStateError);
    expect(sent, [1, 2]);
    expect(done, [1]);
  });
}
