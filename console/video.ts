export type VideoMode = 'direct' | 'mjpeg';

export interface VideoCallbacks {
  onSize(width: number, height: number): void;
  onState(state: 'connecting' | 'playing' | 'stalled'): void;
  /** Direct video cannot work here, so the caller should switch to MJPEG. */
  onUnsupported(reason: string): void;
}

export interface VideoStream {
  element: HTMLElement;
  frames: number;
  stop(): void;
}

export const directSupported = () => window.isSecureContext && 'VideoDecoder' in window;

const ACK = 2;
const RESYNC = 3;
const FLOW_WINDOW = 8;
const DECODE_HIGH = 6;
const DECODE_LOW = 3;

/** H.264 over WebSocket, decoded with WebCodecs. Message: key flag, uint64 LE timestamp, Annex B data. */
export function startDirect(url: string, cb: VideoCallbacks): VideoStream {
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d', { alpha: false, desynchronized: true })!;
  const stream: VideoStream = { element: canvas, frames: 0, stop };

  let socket: WebSocket | null = null;
  let decoder: VideoDecoder | null = null;
  let latest: VideoFrame | null = null;
  let frame = 0;
  let stopped = false;
  let retry = 0;
  let retryTimer = 0;
  let stallTimer = 0;
  let pendingAck: number | null = null;
  let backpressured = false;
  let resyncing = false;
  let failures = 0;
  let acceleration: HardwareAcceleration = 'prefer-hardware';

  function connect() {
    cb.onState('connecting');
    const ws = new WebSocket(`${url}?flow=${FLOW_WINDOW}`);
    ws.binaryType = 'arraybuffer';
    socket = ws;
    ws.onmessage = (event) => {
      if (event.data instanceof ArrayBuffer && event.data.byteLength > 9) receive(event.data);
    };
    ws.onclose = () => {
      if (stopped || socket !== ws) return;
      socket = null;
      reset();
      cb.onState('connecting');
      retryTimer = window.setTimeout(connect, Math.min(250 * 2 ** retry++, 5000));
    };
  }

  function receive(message: ArrayBuffer) {
    const view = new DataView(message);
    const key = view.getUint8(0) === 1;
    const timestamp = Number(view.getBigUint64(1, true));
    if (!decoder) {
      if (!key) return resync();
      decoder = createDecoder();
      if (!decoder) return;
    }
    resyncing = false;
    try {
      decoder.decode(new EncodedVideoChunk({ type: key ? 'key' : 'delta', timestamp, data: new Uint8Array(message, 9) }));
    } catch {
      return fail();
    }
    pendingAck = timestamp;
    if (decoder.decodeQueueSize >= DECODE_HIGH) backpressured = true;
    acknowledge();
  }

  function createDecoder(): VideoDecoder | null {
    try {
      const instance = new VideoDecoder({
        output: (output) => {
          if (instance !== decoder) return output.close();
          failures = 0;
          retry = 0;
          latest?.close();
          latest = output;
          if (!frame) frame = requestAnimationFrame(draw);
        },
        error: () => instance === decoder && fail(),
      });
      instance.ondequeue = () => instance === decoder && acknowledge();
      instance.configure({ codec: 'avc1.42E02A', hardwareAcceleration: acceleration, optimizeForLatency: true });
      return instance;
    } catch (error) {
      cb.onUnsupported(String(error));
      return null;
    }
  }

  function draw() {
    frame = 0;
    if (!latest) return;
    if (canvas.width !== latest.displayWidth || canvas.height !== latest.displayHeight) {
      canvas.width = latest.displayWidth;
      canvas.height = latest.displayHeight;
      cb.onSize(canvas.width, canvas.height);
    }
    context.drawImage(latest, 0, 0);
    latest.close();
    latest = null;
    stream.frames++;
    cb.onState('playing');
    clearTimeout(stallTimer);
    stallTimer = window.setTimeout(() => cb.onState('stalled'), 4000);
  }

  function acknowledge() {
    if (pendingAck === null || !decoder || (backpressured && decoder.decodeQueueSize > DECODE_LOW)) return;
    backpressured = false;
    const message = new DataView(new ArrayBuffer(9));
    message.setUint8(0, ACK);
    message.setBigUint64(1, BigInt(pendingAck), true);
    pendingAck = null;
    if (socket?.readyState === WebSocket.OPEN) socket.send(message.buffer as ArrayBuffer);
  }

  function resync() {
    if (resyncing || socket?.readyState !== WebSocket.OPEN) return;
    resyncing = true;
    socket.send(Uint8Array.of(RESYNC));
  }

  function fail() {
    reset();
    acceleration = 'no-preference';
    if (++failures >= 5) return cb.onUnsupported('This device could not decode the H.264 stream.');
    resync();
  }

  function reset() {
    if (decoder && decoder.state !== 'closed') decoder.close();
    decoder = null;
    latest?.close();
    latest = null;
    pendingAck = null;
    backpressured = false;
    resyncing = false;
  }

  function stop() {
    stopped = true;
    clearTimeout(retryTimer);
    clearTimeout(stallTimer);
    cancelAnimationFrame(frame);
    socket?.close();
    reset();
  }

  connect();
  return stream;
}

export function startMjpeg(url: string, cb: VideoCallbacks): VideoStream {
  const image = new Image();
  image.draggable = false;
  const stream: VideoStream = { element: image, frames: 0, stop };
  let retryTimer = 0;
  let width = 0;
  let height = 0;

  const load = () => {
    cb.onState('connecting');
    image.src = `${url}?t=${Date.now()}`;
  };
  // Browsers differ on when a multipart image fires "load", so watch its size as well.
  const poll = window.setInterval(() => {
    if (!image.naturalWidth) return;
    if (image.naturalWidth !== width || image.naturalHeight !== height) {
      width = image.naturalWidth;
      height = image.naturalHeight;
      stream.frames++;
      cb.onSize(width, height);
      cb.onState('playing');
    }
  }, 250);
  image.onerror = () => {
    width = height = 0;
    cb.onState('connecting');
    retryTimer = window.setTimeout(load, 2000);
  };

  function stop() {
    clearInterval(poll);
    clearTimeout(retryTimer);
    image.onerror = null;
    image.src = 'data:,';
  }

  load();
  return stream;
}
