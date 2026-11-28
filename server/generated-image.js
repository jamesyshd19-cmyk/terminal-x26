import { cacheMedia } from './media.js';
import { hasKey } from './openai.js';

// One explicit generation request produces one original image in the existing slide picture format.
export async function generateSlideImage(prompt, {env = process.env, fetchImpl = globalThis.fetch} = {}) {
  if (typeof prompt !== 'string' || !prompt.trim() || prompt.length > 1000) {
    throw new Error('Supply an image description of 1 to 1000 characters.');
  }
  if (!hasKey(env)) throw new Error('Original images require OPENAI_API_KEY on the presenting computer.');
  const response = await fetchImpl('https://api.openai.com/v1/images/generations', {
    method:'POST', headers:{'content-type':'application/json', authorization:'Bearer '+env.OPENAI_API_KEY.trim()},
    signal:AbortSignal.timeout(120000),
    body:JSON.stringify({model:'gpt-image-1', n:1, size:'1536x1024', quality:'low', output_format:'jpeg',
      prompt:'Create one original slide illustration. Use a clear composition readable from across a room. Subject: '+prompt.trim()})
  });
  if (!response.ok) throw new Error('OpenAI image generation returned HTTP '+response.status+'.');
  const encoded = (await response.json()).data?.[0]?.b64_json;
  if (typeof encoded !== 'string' || !encoded.length || encoded.length > 8 * 1024 * 1024 ||
      !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) throw new Error('Invalid generated image response.');
  const bytes = Buffer.from(encoded, 'base64');
  if (bytes[0] !== 255 || bytes[1] !== 216 || bytes[2] !== 255 ||
      bytes.at(-2) !== 255 || bytes.at(-1) !== 217) throw new Error('Invalid generated JPEG image.');
  return {url:'/media/'+cacheMedia(bytes,'image/jpeg'), alt:prompt.trim().slice(0,160),
    credit:'AI-generated illustration · OpenAI', sourceUrl:''};
}
