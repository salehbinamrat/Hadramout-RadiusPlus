import sharp from 'sharp';
import { parseCardDesign, decodeDesignImage, MAX_DESIGN_BYTES } from './voucher-design-file';

export async function readBoundedDesign(request: Request): Promise<unknown> {
  const reader = request.body?.getReader();
  if (!reader) throw new Error('empty');
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const {done,value} = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_DESIGN_BYTES) {
        await reader.cancel();
        throw new RangeError('size');
      }
      chunks.push(value);
    }
    return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks)));
  } finally { reader.releaseLock(); }
}

export async function validateVoucherDesign(raw:unknown) {
  const design = parseCardDesign(raw);
  let image: {width:number;height:number;type:string}|null = null;
  if (design.background) {
    const decoded=decodeDesignImage(design.background);
    const input=sharp(Buffer.from(decoded.bytes),{limitInputPixels:16000000,failOn:'warning'});
    const metadata=await input.metadata();
    const {width,height,format,pages}=metadata;
    if(!width||!height||width>8192||height>8192||width*height>16000000||(pages??1)!==1||'image/'+format!==decoded.type) throw new Error('image');
    // Decode pixel data as well as metadata, rejecting damaged raster files.
    await input.toColourspace('srgb').ensureAlpha().raw().toBuffer();
    image={width,height,type:decoded.type};
  }
  return {version:design.version,elementCount:design.items.length,image};
}
