import { useEffect, useRef } from 'react'

/**
 * The planet, drawn as beads with WebGL and no library.
 * `gate`: the whole planet with its ring. `hub`: only the horizon, with one satellite for each device online.
 * It is decoration: without WebGL the gradient behind it stays, and with reduced motion it is one still picture.
 */
type Props = { view: 'gate' | 'hub'; satellites?: number; alarm?: boolean; boost?: boolean }

const VERTEX = `
attribute vec4 a;uniform float t,go,scale,px,alarm,tilt,hub;uniform vec2 at,size;varying vec3 col;varying float alpha;
float wave(vec3 p){return sin(p.x*3.1+t*.11+sin(p.z*2.7))*.5+sin(p.z*5.3-t*.09+sin(p.y*4.1)*1.3)*.32+sin((p.x+p.y)*9.1+t*.17)*.14;}
void main(){
  float kind=floor(a.w),seed=fract(a.w);vec3 p;float r=1.,big=1.;
  float c=cos(tilt),s=sin(tilt);
  if(kind<.5){
    float w=wave(a.xyz);r=1.+w*.045;
    float y=t*.035,cy=cos(y),sy=sin(y);p=vec3(a.x*cy+a.z*sy,a.y,a.z*cy-a.x*sy)*r;
    float band=sin(a.x*4.+t*.23+a.z*3.)*sin(a.y*8.-t*.19+a.x*2.+w);
    float lit=smoothstep(.45,1.,band)*step(.62,seed+band*.22);
    vec3 hot=mix(vec3(.72,.86,1.),vec3(1.,.55,.42),alarm);
    float ridge=smoothstep(-.5,.8,w);
    col=mix(mix(vec3(.02,.05,.24),vec3(.13,.27,.98),ridge),hot,lit*lit);
    big=.8+seed*.35+lit*.7;alpha=1.;
  }else{
    float sat=step(1.5,kind);
    float R=a.y,ang=a.x+t*(.16+.5*go)/(R*sqrt(R))*(1.+sat*1.6);
    p=vec3(cos(ang)*R,a.z,sin(ang)*R);
    // Over the horizon every satellite stays in sight: it crosses beside the words, then starts again.
    float cross=mix(-.12,.66,fract(a.x/6.2832+t*.006*(1.+a.z)));
    if(hub>.5)p=vec3(sin(cross)*R,cos(cross)*R*c,-cos(cross)*R*s);
    col=mix(vec3(.24,.38,1.),vec3(.85,.92,1.),max(sat,seed*seed));
    big=mix(.45+seed*.5,mix(3.2,1.9,hub),sat);alpha=mix(.35+seed*.5,1.,sat);if(hub>.5)alpha*=smoothstep(.66,.56,cross)*smoothstep(-.12,-.04,cross);
  }
  p=vec3(p.x,p.y*c-p.z*s,p.y*s+p.z*c);
  float roll=kind<.5||hub>.5?0.:.32;p.xy=vec2(p.x*cos(roll)-p.y*sin(roll),p.x*sin(roll)+p.y*cos(roll));
  if(kind<.5?p.z<-.08:(hub<.5&&p.z<0.&&length(p.xy)<.985)){gl_Position=vec4(2.,2.,2.,1.);gl_PointSize=0.;return;}
  float near=1./(1.-p.z*.22);
  vec2 q=p.xy*near*scale*(1.+go*.55)+at;
  gl_Position=vec4(q.x*size.y/size.x,q.y,-p.z*.4,1.);
  float edge=kind<.5?smoothstep(-.08,.5,p.z):1.;col*=mix(.4,1.,edge);
  gl_PointSize=px*big*near*(kind<.5?mix(.6,1.,edge):1.);
}`
const FRAGMENT = `precision mediump float;varying vec3 col;varying float alpha;
void main(){vec2 c=gl_PointCoord*2.-1.;float d=dot(c,c);if(d>1.)discard;
vec3 n=vec3(c.x,-c.y,sqrt(1.-d));float l=max(0.,dot(n,normalize(vec3(-.45,.75,.55))));
gl_FragColor=vec4((col*(.28+.95*l)+pow(l,18.)*.35)*alpha,alpha);}`

function points(view: Props['view'], satellites: number) {
  const out: number[] = []
  const golden = Math.PI * (3 - Math.sqrt(5))
  // The horizon needs only the cap of the planet, but much denser.
  const [n, floor] = view === 'gate' ? [15000, -1] : [17000, 0.66]
  for (let i = 0; i < n; i++) {
    const y = 1 - ((i + 0.5) / n) * (1 - floor), r = Math.sqrt(1 - y * y), a = i * golden
    out.push(Math.cos(a) * r, y, Math.sin(a) * r, Math.random() * 0.99)
  }
  if (view === 'gate') for (let i = 0; i < 5200; i++) {
    const band = Math.random() < 0.7 ? 1.42 + Math.random() * 0.22 : 1.74 + Math.random() * 0.14
    out.push(Math.random() * 6.2832, band, (Math.random() - 0.5) * 0.012, 1 + Math.random() * 0.99)
  }
  for (let i = 0; i < Math.min(satellites, 24); i++) out.push((i / satellites) * 6.2832 + i * 0.4, view === 'gate' ? 1.7 : 1.05 + (i % 4) * 0.03, view === 'gate' ? 0 : (i % 3) * 0.3, 2.5)
  return new Float32Array(out)
}

export default function Scene({ view, satellites = 3, alarm = false, boost = false }: Props) {
  const ref = useRef<HTMLCanvasElement>(null)
  const now = useRef({ alarm, boost })
  now.current = { alarm, boost }

  useEffect(() => {
    const canvas = ref.current!
    const gl = canvas.getContext('webgl', { alpha: true, antialias: false, premultipliedAlpha: true, powerPreference: 'low-power' })
    if (!gl) return
    const program = gl.createProgram()!
    for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]] as const) {
      const shader = gl.createShader(type)!
      gl.shaderSource(shader, source)
      gl.compileShader(shader)
      gl.attachShader(program, shader)
    }
    gl.linkProgram(program)
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return
    gl.useProgram(program)
    const data = points(view, satellites)
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer())
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW)
    const a = gl.getAttribLocation(program, 'a')
    gl.enableVertexAttribArray(a)
    gl.vertexAttribPointer(a, 4, gl.FLOAT, false, 0, 0)
    gl.enable(gl.DEPTH_TEST)
    gl.enable(gl.BLEND)
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
    const u = Object.fromEntries(['t', 'go', 'scale', 'px', 'alarm', 'tilt', 'hub', 'at', 'size'].map((k) => [k, gl.getUniformLocation(program, k)]))

    const still = matchMedia('(prefers-reduced-motion: reduce)')
    let frame = 0, before = 0, time = 40, go = 0, red = now.current.alarm ? 1 : 0, seen = true, dirty = true
    const lean = [0, 0], aim = [0, 0]
    const draw = (stamp: number) => {
      frame = requestAnimationFrame(draw)
      const gap = stamp - before
      // 30 frames a second is enough for something this slow, and spares the battery.
      if (document.hidden || !seen || (still.matches && !dirty) || gap < (view === 'hub' ? 32 : 15)) return
      before = stamp
      const step = Math.min(gap, 100) / 1000
      const w = canvas.clientWidth, h = canvas.clientHeight, q = Math.min(2, devicePixelRatio)
      if (!w || !h) return
      dirty = false
      if (canvas.width !== Math.round(w * q) || canvas.height !== Math.round(h * q)) { canvas.width = Math.round(w * q); canvas.height = Math.round(h * q) }
      go += ((now.current.boost ? 1 : 0) - go) * Math.min(1, step * 5)
      red += ((now.current.alarm ? 1 : 0) - red) * Math.min(1, step * 3)
      time += step * (1 + go * 9)
      for (const i of [0, 1]) lean[i] += (aim[i] - lean[i]) * 0.05
      const wide = w / h
      const [scale, x, y, tilt] = view === 'hub' ? [Math.max(2.6, wide * 1.12), wide * 0.3, -Math.max(2.6, wide * 1.12) * 1.02 - 0.16, 0.42] : wide > 1.05 ? [0.84, wide * 0.5, 0.04, 0.36] : [0.62, wide * 0.32, 0.36, 0.36]
      gl.viewport(0, 0, canvas.width, canvas.height)
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT)
      gl.uniform1f(u.t, time)
      gl.uniform1f(u.go, go)
      gl.uniform1f(u.hub, view === 'hub' ? 1 : 0)
      gl.uniform1f(u.scale, scale)
      gl.uniform1f(u.alarm, red)
      gl.uniform1f(u.tilt, tilt + lean[1] * 0.06)
      gl.uniform1f(u.px, Math.max(2.4, h * (view === 'hub' ? 0.0125 : 0.0068)) * q)
      gl.uniform2f(u.at, x + lean[0] * 0.04, y - lean[1] * 0.03)
      gl.uniform2f(u.size, w, h)
      gl.drawArrays(gl.POINTS, 0, data.length / 4)
    }
    const touch = () => { dirty = true }
    const resize = new ResizeObserver(touch)
    resize.observe(canvas)
    const watch = new IntersectionObserver(([e]) => { seen = e.isIntersecting })
    watch.observe(canvas)
    const follow = (e: PointerEvent) => { if (e.pointerType === 'mouse') { aim[0] = (e.clientX / innerWidth) * 2 - 1; aim[1] = (e.clientY / innerHeight) * 2 - 1 } }
    addEventListener('pointermove', follow, { passive: true })
    frame = requestAnimationFrame(draw)
    return () => {
      cancelAnimationFrame(frame)
      resize.disconnect()
      watch.disconnect()
      removeEventListener('pointermove', follow)
      gl.deleteProgram(program)
    }
  }, [view, satellites])

  return <canvas ref={ref} className="scene" aria-hidden="true" />
}
