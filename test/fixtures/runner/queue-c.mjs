// For test/runner-ends.test.mjs: one of four files in a queue (queue-body.mjs says what it does).
import { queued } from './queue-body.mjs';

queued('queue-c');
