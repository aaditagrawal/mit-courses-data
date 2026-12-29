// WebGL2 renderer: one instanced draw each for edges, nodes (with their Canvas-style blurred shadow) and label glyphs.
// Programs are linked here and first used at the next redraw, so nothing waits for the shader compiler.
import { FACE, labelAlpha, type Renderer, type Scene, type View } from "./types";
const HEAD = `#version 300 es
precision highp float;precision highp int;precision highp sampler2D;layout(std140)uniform U{vec4 V,C;vec4 W;};uniform sampler2D N,A;
`,
  AT = `vec4 T(uint i){return texelFetch(N,ivec2(i&63u,i>>6),0);}void P(vec2 p){gl_Position=vec4((p*C.xy-1.)*vec2(1,-1),0,1);}
`;
// Edge: vis-network's "continuous" static Bezier. Lines thinner than a pixel keep one pixel of width at reduced coverage.
const EV =
  HEAD +
  AT +
  `layout(location=0)in uvec2 e;layout(location=1)in vec4 c;layout(location=2)in float h;out vec4 o;out vec2 q;void main(){
vec2 a=T(e.x).xy*V.x+V.yz,b=T(e.y).xy*V.x+V.yz,d=b-a,m=abs(d),v=a+vec2(d.x<0.?-1.:1.,d.y>0.?1.:-1.)*min(vec2(max(m.x,m.y)*.5),m);
float t=float(gl_VertexID>>1)/W.z,w=h>0.?W.y:W.x,z=max(w,1.)*.5+.5;vec2 g=mix(v-a,b-v,t);g=dot(g,g)>0.?normalize(g):vec2(1,0);
q=vec2(float(gl_VertexID&1)*2.-1.,1)*z;P(mix(mix(a,v,t),mix(v,b,t),t)+vec2(-g.y,g.x)*q.x);o=vec4(c.rgb,1)*min(w,1.)*(h>0.?.8:1.);}`;
const EF = HEAD + `in vec4 o;in vec2 q;out vec4 r;void main(){r=o*clamp(q.y-abs(q.x),0.,1.);}`;
// Node: shadow (Gaussian of shadowBlur/2 device pixels, unaffected by zoom, as Canvas does), fill, then border.
const NV =
  HEAD +
  AT +
  `layout(location=0)in uint i;out vec2 q;flat out vec4 f,s,b;flat out float z,B;void main(){vec4 t=T(i);int k=int(t.z)>>7,l=k&3;uint c=uint(t.w);
z=mod(t.z,128.)*V.x;f=vec4(c>>16,(c>>8)&255u,c&255u,255)/255.;s=l<1?vec4(5,.3,3,0):l<2?vec4(7.5,.4,5,1):vec4(6,.4,4,2);
B=min(2.*z,((k&4)>0?l<1?2.:4.:l<1?0.:2.)*C.z);b=vec4((k&12)>0?1.:l<2?.3:.5);
float g=z/s.x,m=s.x*sqrt(2.*log(max(1.,(1.-exp(-.5*g*g))*s.y*510.)))+z+s.z,n=max(m,z*(l>1?1.5:1.)+B+1.);q=(vec2(gl_VertexID&1,gl_VertexID>>1)*2.-1.)*n;P(t.xy*V.x+V.yz+q);}`;
const NF =
  HEAD +
  `in vec2 q;flat in vec4 f,s,b;flat in float z,B;out vec4 r;float H(float x){return 1./(1.+exp(-x*(1.5976+.07056*x*x)));}float S(float d,float r){return H(d+r)-H(d-r);}
void main(){vec2 p=(q-vec2(0,s.z))/s.x;float g=z/s.x,d,a;if(s.w<2.){float u=g-.6*g*g/(g*g*g+5.);a=S(length(p),u)*(1.-exp(-.5*g*g))/S(0.,u);d=length(q)-z;}else{p=vec2(p.x+p.y,p.x-p.y)*.70711;g*=.70711;a=S(p.x,g)*S(p.y,g);d=(abs(q.x)+abs(q.y)-z)*.70711;}
float c=clamp(.5-d,0.,1.);r=f*c+vec4(0,0,0,a*s.y)*(1.-c);if(B>0.){c=clamp(.5+B*.5-abs(d),0.,1.)*b.x;r=r*(1.-c)+c;}}`;
// Glyph: C.w current scale / atlas scale, W.w and V.w opacity of 12 and 14 px text. K: advance, baseline, padding, ascent.
const TV =
  HEAD +
  AT +
  `layout(location=0)in uvec4 g;layout(location=1)in uvec4 u;uniform vec4 K[6];uniform vec2 Z;out vec2 q;flat out float o;void main(){vec4 t=T(g.x),k=K[g.z];float a=g.z%3u>1u?V.w:W.w;
if((int(t.z)>>9>0)!=(u.z>0u)||a<0.){gl_Position=vec4(2);return;}vec2 c=vec2(gl_VertexID&1,gl_VertexID>>1),p=t.xy*V.x+V.yz+vec2((float(g.w)-float(u.x)*.5)*k.x,mod(t.z,128.)+k.y)*V.x;if(C.w==1.)p.y=floor(p.y+.5);
q=(vec2(g.yz)+c)*Z/vec2(textureSize(A,0));P(p+(c*Z-k.zw)*C.w);o=g.z%3u<1u?1.:a;}`;
const TF = HEAD + `in vec2 q;flat in float o;out vec4 r;void main(){r=texture(A,q)*o;}`;

export function createGL(canvas: HTMLCanvasElement, s: Scene): Renderer | undefined {
  const gl = canvas.getContext("webgl2", {
    antialias: false,
    depth: false,
    stencil: false,
    failIfMajorPerformanceCaveat: true,
  });
  if (!gl) return;
  const info = gl.getExtension("WEBGL_debug_renderer_info");
  if (
    /swiftshader|llvmpipe|basic render|software/i.test(
      gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER),
    )
  ) {
    gl.getExtension("WEBGL_lose_context")?.loseContext();
    return;
  } // Canvas 2D is faster there
  const program = (v: string, f: string) => {
    const p = gl.createProgram()!;
    for (const [t, src] of [
      [gl.VERTEX_SHADER, v],
      [gl.FRAGMENT_SHADER, f],
    ] as const) {
      const h = gl.createShader(t)!;
      gl.shaderSource(h, src);
      gl.compileShader(h);
      gl.attachShader(p, h);
    }
    gl.linkProgram(p);
    return p;
  };
  const buffer = (data: ArrayBufferView | number, usage: number = gl.STATIC_DRAW) => {
    const b = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, b);
    if (ArrayBuffer.isView(data)) gl.bufferData(gl.ARRAY_BUFFER, data, usage);
    else gl.bufferData(gl.ARRAY_BUFFER, data, usage);
    return b;
  };
  const attr = (i: number, size: number, type: number, float = false) => {
    gl.enableVertexAttribArray(i);
    if (float) gl.vertexAttribPointer(i, size, type, true, 0, 0);
    else gl.vertexAttribIPointer(i, size, type, 0, 0);
    gl.vertexAttribDivisor(i, 1);
  };
  const EP = program(EV, EF),
    NP = program(NV, NF),
    { n, m } = s,
    rows = Math.ceil(n / 64);
  // Edges: endpoints and colour never change, only the highlight byte does.
  const EA = gl.createVertexArray();
  gl.bindVertexArray(EA);
  const ends = new Uint16Array(m * 2),
    tint = new Uint8Array(m * 4);
  for (let i = 0; i < m; i++) {
    ends[2 * i] = s.from[i];
    ends[2 * i + 1] = s.to[i];
    const c = s.rgb[s.to[i]];
    tint.set([c >> 16, c >> 8, c, 255], 4 * i);
  }
  buffer(ends);
  attr(0, 2, gl.UNSIGNED_SHORT);
  buffer(tint);
  attr(1, 4, gl.UNSIGNED_BYTE, true);
  const hot = buffer(s.hot, gl.DYNAMIC_DRAW);
  attr(2, 1, gl.UNSIGNED_BYTE, true);
  // Nodes: drawn in id order, then selected, then hovered ones, like CanvasRenderer._drawNodes.
  const NA = gl.createVertexArray();
  gl.bindVertexArray(NA);
  const order = new Uint16Array(n),
    orderBuffer = buffer(order.byteLength, gl.DYNAMIC_DRAW);
  attr(0, 1, gl.UNSIGNED_SHORT);
  const texel = new Float32Array(64 * rows * 4);
  for (let i = 0; i < n; i++) texel[4 * i + 3] = s.rgb[i];
  const texture = (f: number) => {
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, f);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, f);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  };
  texture(gl.NEAREST);
  gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA32F, 64, rows);
  const U = new Float32Array(12);
  gl.bindBufferBase(gl.UNIFORM_BUFFER, 0, gl.createBuffer());
  gl.bufferData(gl.UNIFORM_BUFFER, 48, gl.DYNAMIC_DRAW);
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  let nodesDirty = true,
    edgesDirty = true,
    text: ReturnType<typeof createText> | undefined;
  const upload = () => {
    let a = 0,
      late: number[] = [],
      last: number[] = [];
    for (let i = 0; i < n; i++) {
      const o = 4 * i,
        t = s.state[i];
      texel[o] = s.x[i];
      texel[o + 1] = s.y[i];
      texel[o + 2] = s.r[i] + 128 * (s.kind[i] | (t << 2));
      if (t & 2) last.push(i);
      else if (t) late.push(i);
      else order[a++] = i;
    }
    for (const i of late) order[a++] = i;
    for (const i of last) order[a++] = i;
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 64, rows, gl.RGBA, gl.FLOAT, texel);
    gl.bindBuffer(gl.ARRAY_BUFFER, orderBuffer);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, order);
    text?.hot([...late, ...last]);
    nodesDirty = false;
  };
  /** Labels: each glyph is rasterised once by the browser's own text engine at the exact device size, then instanced. */
  const createText = () => {
    const p = program(TV, TF);
    gl.useProgram(p);
    gl.uniform1i(gl.getUniformLocation(p, "A"), 1);
    const K = gl.getUniformLocation(p, "K"),
      Z = gl.getUniformLocation(p, "Z");
    gl.activeTexture(gl.TEXTURE1);
    texture(gl.LINEAR);
    gl.activeTexture(gl.TEXTURE0);
    const chars = [...new Set(s.label.join(""))].filter((c) => c !== " "),
      index = new Map(chars.map((c, i) => [c, i])),
      c2 = document.createElement("canvas"),
      ctx = c2.getContext("2d", { willReadFrequently: true })!;
    const run = (ids: Iterable<number>, highlight: boolean) => {
      const a: number[] = [];
      for (const i of ids) {
        const t = s.label[i],
          st = highlight ? 3 : 0;
        for (const y of s.kind[i] ? [s.kind[i] === 1 ? 2 : 1] : [0, 1])
          for (let j = 0; j < t.length; j++)
            if (t[j] !== " ")
              a.push(i, index.get(t[j])!, y + st, j, t.length, 0, highlight ? 1 : 0, 0);
      }
      return Uint16Array.from(a);
    };
    const vao = (d: Uint16Array | null) => {
      const v = gl.createVertexArray();
      gl.bindVertexArray(v);
      const b = buffer(d ?? 0, d ? gl.STATIC_DRAW : gl.DYNAMIC_DRAW);
      for (const i of [0, 1]) {
        gl.enableVertexAttribArray(i);
        gl.vertexAttribIPointer(i, 4, gl.UNSIGNED_SHORT, 16, 8 * i);
        gl.vertexAttribDivisor(i, 1);
      }
      return { v, b, n: d ? d.length / 8 : 0 };
    };
    const all = vao(run(s.label.keys(), false)),
      few = vao(null);
    let F = 0,
      dark = false;
    const raster = (f: number) => {
      F = f;
      const big = 14 * f,
        W = Math.ceil(big * 0.62 + 2 * f + 4),
        H = Math.ceil(big * 1.3 + 2 * f + 4),
        px = Math.ceil(f + 2),
        base = px + Math.ceil(big * 0.95),
        k = new Float32Array(24);
      c2.width = W * chars.length;
      c2.height = H * 6;
      ctx.lineJoin = "round";
      for (let y = 0; y < 6; y++) {
        // rows: outline 12, fill 12, fill 14, then the same in bold
        const z = y % 3 > 1 ? 14 : 12;
        ctx.font = (y > 2 ? "bold " : "") + z * f + FACE;
        ctx.textBaseline = "hanging";
        const hang = ctx.measureText("0");
        ctx.textBaseline = "alphabetic";
        k.set(
          [
            hang.width / f,
            (z === 14 ? 11 : 10) +
              (ctx.measureText("0").actualBoundingBoxAscent - hang.actualBoundingBoxAscent) / f,
            px,
            base,
          ],
          4 * y,
        );
        ctx.lineWidth = 2 * f;
        ctx.strokeStyle = dark ? "rgba(0,0,0,.5)" : "rgba(255,255,255,.8)";
        ctx.fillStyle = dark ? "#fff" : "#0f0f0f";
        chars.forEach((c, i) =>
          y % 3
            ? ctx.fillText(c, i * W + px, y * H + base)
            : ctx.strokeText(c, i * W + px, y * H + base),
        );
      }
      gl.activeTexture(gl.TEXTURE1);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, c2);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      gl.activeTexture(gl.TEXTURE0);
      gl.useProgram(p);
      gl.uniform4fv(K, k);
      gl.uniform2f(Z, W, H);
    };
    return {
      hot: (ids: number[]) => {
        const d = run(ids, true);
        few.n = d.length / 8;
        gl.bindBuffer(gl.ARRAY_BUFFER, few.b);
        gl.bufferData(gl.ARRAY_BUFFER, d, gl.DYNAMIC_DRAW);
      },
      size: (S: number, moving: boolean, isDark: boolean) => {
        const f = Math.min(S, 7);
        if (isDark !== dark || (f !== F && !(moving && F && f < F * 2 && f > F / 2))) {
          dark = isDark;
          raster(f);
        }
        return S / F;
      },
      draw: () => {
        gl.useProgram(p);
        for (const t of [all, few])
          if (t.n) {
            gl.bindVertexArray(t.v);
            gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, t.n);
          }
      },
    };
  };
  return {
    nodes: () => {
      nodesDirty = true;
    },
    edges: () => {
      edgesDirty = true;
    },
    draw(v: View, hideEdges, moving) {
      const S = v.k * v.dpr,
        w = canvas.width,
        h = canvas.height,
        small = labelAlpha(12, v.k),
        large = labelAlpha(14, v.k),
        alpha = Math.max(small, large);
      if (nodesDirty) upload();
      if (edgesDirty) {
        gl.bindBuffer(gl.ARRAY_BUFFER, hot);
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, s.hot);
        edgesDirty = false;
      }
      let ratio = 1;
      if (alpha >= 0) {
        if (!text) {
          text = createText();
          upload();
        }
        ratio = text.size(S, moving, v.dark);
      }
      const N = Math.max(8, Math.min(48, Math.ceil(Math.sqrt(S) * 24)));
      U.set([
        S,
        v.x * v.dpr,
        v.y * v.dpr,
        large,
        2 / w,
        2 / h,
        v.dpr,
        ratio,
        Math.max(v.k, 0.3) * v.dpr,
        Math.max(2.5 * v.k, 0.9) * v.dpr,
        N,
        small,
      ]);
      gl.bufferSubData(gl.UNIFORM_BUFFER, 0, U);
      gl.viewport(0, 0, w, h);
      gl.clear(gl.COLOR_BUFFER_BIT);
      if (!hideEdges) {
        gl.useProgram(EP);
        gl.bindVertexArray(EA);
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 2 * N + 2, m);
      }
      gl.useProgram(NP);
      gl.bindVertexArray(NA);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, n);
      if (alpha >= 0) text!.draw();
    },
  };
}
