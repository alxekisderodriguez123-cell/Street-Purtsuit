import {
  generateRoadTextureBuffers,
  generateRoadsideTextureBuffers,
} from './proceduralTexturePixels';

export type TextureWorkerRequest =
  | { id: number; kind: 'road' }
  | { id: number; kind: 'roadside' };

export type TextureWorkerResponse =
  | {
      id: number;
      kind: 'road';
      roadWidth: number;
      roadHeight: number;
      roadRgba: ArrayBuffer;
      auxWidth: number;
      auxHeight: number;
      roughnessRgba: ArrayBuffer;
      normalRgba: ArrayBuffer;
    }
  | {
      id: number;
      kind: 'roadside';
      barrierWidth: number;
      barrierHeight: number;
      barrierRgba: ArrayBuffer;
      sidewalkWidth: number;
      sidewalkHeight: number;
      sidewalkRgba: ArrayBuffer;
      grassWidth: number;
      grassHeight: number;
      grassRgba: ArrayBuffer;
    };

const ctx = self as unknown as {
  onmessage: ((e: MessageEvent<TextureWorkerRequest>) => void) | null;
  postMessage: (message: TextureWorkerResponse, transfer: Transferable[]) => void;
};

ctx.onmessage = (event: MessageEvent<TextureWorkerRequest>) => {
  const msg = event.data;
  if (!msg) return;
  if (msg.kind === 'road') {
    const res = generateRoadTextureBuffers();
    ctx.postMessage(
      {
        id: msg.id,
        kind: 'road',
        ...res,
      },
      [res.roadRgba, res.roughnessRgba, res.normalRgba]
    );
  } else if (msg.kind === 'roadside') {
    const res = generateRoadsideTextureBuffers();
    ctx.postMessage(
      {
        id: msg.id,
        kind: 'roadside',
        ...res,
      },
      [res.barrierRgba, res.sidewalkRgba, res.grassRgba]
    );
  }
};
