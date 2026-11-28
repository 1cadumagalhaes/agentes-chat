import { Skia, type SkRuntimeEffect } from "@shopify/react-native-skia";

/**
 * The launch's dive (./logic.ts) as one SkSL pass on the sky's own cells (`px`): the team's day sky, Bayer-dithered
 * over its tones (`pal`, deep at the top, light at the horizon), with the clouds coming at the camera over it (`cl`:
 * x, y, cell and alpha each, farthest first; each on its own grid of pixels that grow as it nears, its underside every
 * other pixel, shown in through the dither). The sky's pixels come in over the native image's flat color (`ground`) as
 * `sky` goes to 1. Leaving, the last cloud closes from the edges (`close`) and opens on the app from the middle
 * (`open`): there it draws nothing and the app under the splash shows. `cloudCell` and `exitCell` in ./logic.ts mirror
 * it.
 */
const SOURCE = `
uniform float2 size;
uniform float px;
uniform float t;
uniform float4 pal[8];
uniform float4 cl[9];
uniform float4 ground;
uniform float sky;
uniform float close;
uniform float open;

float b2(float a, float b) {
  return a < 0.5 ? (b < 0.5 ? 0.0 : 3.0) : (b < 0.5 ? 2.0 : 1.0);
}

float bayer(float x, float y) {
  float x0 = mod(x, 2.0);
  float y0 = mod(y, 2.0);
  float x1 = mod(floor(x / 2.0), 2.0);
  float y1 = mod(floor(y / 2.0), 2.0);
  return (4.0 * b2(x0, y0) + b2(x1, y1) + 0.5) / 16.0;
}

float4 tone(float idx) {
  float4 c = pal[0];
  for (int i = 1; i < 8; i++) {
    if (abs(float(i) - idx) < 0.5) c = pal[i];
  }
  return c;
}

bool inPuff(float gx, float gy, float x, float y, float r) {
  float dx = gx - x;
  float dy = gy - y;
  return dx * dx + dy * dy <= r * r;
}

// 0: not the cloud; 1: its body; 2: its underside.
float cloudCell(float gx, float gy) {
  bool inside = inPuff(gx, gy, 0.0, 0.0, 3.2) || inPuff(gx, gy, 4.2, 0.6, 2.4) || inPuff(gx, gy, -4.0, 0.8, 2.2)
    || inPuff(gx, gy, 1.6, -1.8, 2.4) || inPuff(gx, gy, 7.4, 1.4, 1.5) || inPuff(gx, gy, -6.8, 1.5, 1.4);
  if (!inside) return 0.0;
  return gy > 1.0 ? 2.0 : 1.0;
}

half4 main(float2 pos) {
  // The last cloud, on a grid twice the sky's: closing from the edges, then opening on the app from the middle.
  if (close > 0.0) {
    float cell = px * 2.0;
    float ex = floor(pos.x / cell);
    float ey = floor(pos.y / cell);
    float d = distance(float2(ex * cell + cell * 0.5, ey * cell + cell * 0.5), size * 0.5) / length(size * 0.5);
    float eb = bayer(ex, ey);
    if (open > 0.0 && d < open * 1.25 - eb * 0.25) return half4(0.0);
    if (open > 0.0 || d * 0.5 + 0.5 > 1.0 - close + eb * 0.35) {
      return half4(eb < 0.5 ? pal[7] : mix(pal[7], pal[6], 0.45));
    }
  }
  float x = floor(pos.x / px);
  float y = floor(pos.y / px);
  float b = bayer(x, y);
  // Before its pixels are all in, the native image's flat color where they aren't yet.
  if (b >= sky) return half4(ground);
  float u = x * px / size.x;
  float v = y * px / size.y;
  float su = (u - 0.5) * 1.5;
  float sv = (v - 1.2) * 2.4;
  float sun = 0.22 * exp(-(su * su + sv * sv));
  float f = clamp(pow(v, 0.9) * 0.9 + 0.05 * sin(u * 5.2 + v * 3.0 + t * 0.25) + sun, 0.0, 1.0);
  float s = f * 7.0;
  float lo = floor(s);
  float4 c = tone(min(7.0, (s - lo > b) ? lo + 1.0 : lo));
  for (int i = 0; i < 9; i++) {
    float4 k = cl[i];
    if (k.w > 0.0) {
      float gx = floor((pos.x - k.x) / k.z);
      float gy = floor((pos.y - k.y) / k.z);
      if (gx >= -8.0 && gx <= 9.0 && gy >= -5.0 && gy <= 3.0) {
        float kind = cloudCell(gx, gy);
        bool shows = kind > 0.5 && bayer(gx, gy) < k.w && !(kind > 1.5 && mod(gx + gy, 2.0) > 0.5);
        if (shows) c = kind > 1.5 ? pal[6] : pal[7];
      }
    }
  }
  return half4(c);
}
`;

let effect: SkRuntimeEffect | null | undefined;

/** The dive's shader, made once (null where the platform can't compile it: the splash then shows its flat color and leaves with a fade). */
export function diveEffect(): SkRuntimeEffect | null {
  if (effect === undefined) {
    try {
      effect = Skia.RuntimeEffect.Make(SOURCE);
    } catch {
      effect = null;
    }
  }
  return effect;
}
