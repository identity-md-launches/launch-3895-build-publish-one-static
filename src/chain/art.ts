import { DecodeError, decodeUtf8 } from './abi.ts';

const JSON_PREFIX = 'data:application/json;base64,';
export const SVG_PREFIX = 'data:image/svg+xml;base64,';
const SVG_NAMESPACE = 'http://www.w3.org/2000/svg';
const MAX_DEPTH = 32;

/**
 * An allow-list, not a block-list: exactly the elements and attributes the released renderer
 * emits (test/viewer/MarkupCheck.sol in the source archive). Scripts, styles, foreignObject,
 * image, use, href, event handlers, entities, comments and declarations are all absent from it.
 */
const ELEMENTS = new Set(
  'svg title desc defs radialGradient linearGradient stop clipPath path circle g text tspan'.split(' '),
);
const ATTRIBUTES = new Set(
  ('xmlns viewBox width height role aria-label id cx cy r offset stop-color stop-opacity x1 y1 x2 y2 d fill ' +
    'clip-path stroke stroke-opacity stroke-width stroke-linejoin stroke-dasharray stroke-dashoffset ' +
    'fill-opacity opacity transform font-family font-weight text-anchor font-size letter-spacing x y').split(' '),
);

const refuse = (reason: string): never => {
  throw new DecodeError(`The SVG was refused: ${reason}.`);
};

function checkAttribute(name: string, value: string) {
  if (!ATTRIBUTES.has(name)) refuse('it has an attribute that is not allowed');
  if (/[<&\\]/.test(value)) refuse('it has an escaped attribute value');
  if (name === 'xmlns') {
    if (value !== SVG_NAMESPACE) refuse('it has the wrong namespace');
    return;
  }
  // A colon rules out every URL scheme; the only reference allowed is a whole-value url(#id).
  if (value.includes(':') || value.includes('//')) refuse('it refers to something outside itself');
  if (/url/i.test(value) && !/^url\(#[\w-]+\)$/.test(value)) refuse('it refers to something outside itself');
}

/** Throws unless the text is one balanced SVG document made only of allowed markup. */
export function validateSvg(svg: string): void {
  const tag = /<(\/?)([A-Za-z][\w-]*)((?: [A-Za-z][\w:-]*="[^"]*")*)(\/?)>/y;
  const stack: string[] = [];
  let position = 0;
  let roots = 0;
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(svg)) refuse('it has control characters');
  while (position < svg.length) {
    if (svg[position] !== '<') {
      const next = svg.indexOf('<', position);
      const text = svg.slice(position, next === -1 ? svg.length : next);
      if (/[&>]/.test(text)) refuse('it has escaped text');
      if (stack.length === 0) refuse('it has text outside the drawing');
      position += text.length;
      continue;
    }
    tag.lastIndex = position;
    const match = tag.exec(svg);
    if (!match) return refuse('its markup is malformed');
    const [whole, closing, name, attributes, selfClosing] = match as unknown as [string, string, string, string, string];
    if (!ELEMENTS.has(name)) refuse('it has an element that is not allowed');
    if (closing) {
      if (attributes || selfClosing || stack.pop() !== name) refuse('its tags are unbalanced');
    } else {
      if (stack.length === 0 && (name !== 'svg' || ++roots > 1)) refuse('it does not have one svg root');
      const seen = new Set<string>();
      for (const [, key, value] of attributes.matchAll(/ ([\w:-]+)="([^"]*)"/g)) {
        if (seen.has(key!)) refuse('it repeats an attribute');
        seen.add(key!);
        checkAttribute(key!, value!);
      }
      if (stack.length === 0 && !seen.has('xmlns')) refuse('it has no namespace');
      if (!selfClosing) stack.push(name);
      if (stack.length > MAX_DEPTH) refuse('it is nested too deeply');
    }
    position += whole.length;
  }
  if (roots !== 1 || stack.length > 0) refuse('it is incomplete');
}

export function decodeBase64(text: string): Uint8Array {
  if (text.length === 0 || text.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(text)) {
    throw new DecodeError('The reply has malformed base64.');
  }
  const binary = atob(text);
  if (btoa(binary) !== text) throw new DecodeError('The reply has malformed base64.');
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

function encodeBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x2000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x2000));
  return btoa(binary);
}

/** A checked SVG as the only kind of URL the page ever gives to an img element. */
export function svgToDataUrl(svg: string): string {
  validateSvg(svg);
  return SVG_PREFIX + encodeBase64(new TextEncoder().encode(svg));
}

export interface TokenMetadata {
  name: string;
  description: string;
  attributes: { trait: string; value: string }[];
}

export function decodeTokenUri(uri: string, id: number): { metadata: TokenMetadata; src: string } {
  if (!uri.startsWith(JSON_PREFIX)) throw new DecodeError('The metadata is not a base64 JSON data URI.');
  let json: unknown;
  try {
    json = JSON.parse(decodeUtf8(decodeBase64(uri.slice(JSON_PREFIX.length))));
  } catch (error) {
    if (error instanceof DecodeError) throw error;
    throw new DecodeError('The metadata is not valid JSON.');
  }
  const { name, description, attributes, image } = (json ?? {}) as Record<string, unknown>;
  if (typeof name !== 'string' || typeof description !== 'string' || !Array.isArray(attributes)) {
    throw new DecodeError('The metadata is missing its name, description or attributes.');
  }
  const traits = attributes.map((entry: unknown) => {
    const { trait_type: trait, value } = (entry ?? {}) as Record<string, unknown>;
    if (typeof trait !== 'string' || (typeof value !== 'string' && typeof value !== 'number')) {
      throw new DecodeError('The metadata has a malformed attribute.');
    }
    return { trait, value: String(value) };
  });
  const meridians = traits.filter(({ trait }) => trait === 'Meridian');
  if (meridians.length !== 1 || meridians[0]!.value !== String(id)) {
    throw new DecodeError('The metadata describes a different piece.');
  }
  if (typeof image !== 'string' || !image.startsWith(SVG_PREFIX)) {
    throw new DecodeError('The metadata has no base64 SVG image.');
  }
  const src = svgToDataUrl(decodeUtf8(decodeBase64(image.slice(SVG_PREFIX.length))));
  return { metadata: { name, description, attributes: traits }, src };
}
