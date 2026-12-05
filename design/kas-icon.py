# Ikon aplikasi KAS bergaya ikon BDG: kotak hitam berbingkai emas, candi bentar, Gunung Agung, matahari, huruf tebal, garis merah-hijau.
def art():
    gate_left = [(134,288),(134,256),(148,256),(148,238),(160,238),(160,220),(172,220),(172,202),(184,202),(184,184),(196,184),(196,166),(208,166),(208,150),(220,150),(220,136),(232,136),(232,124),(244,124),(244,288)]
    gate_right = [(512-x, y) for x, y in gate_left]
    pts = lambda p: ' '.join(f'{x},{y}' for x, y in p)
    # ornamen samping tiap tingkat (gaya kuping candi)
    orn = ''.join(f'<circle cx="{x}" cy="{y}" r="5" fill="#fff"/><circle cx="{512-x}" cy="{y}" r="5" fill="#fff"/>'
                  for x, y in [(148,256),(160,238),(172,220),(184,202),(196,184),(208,166),(220,150),(232,136)])
    panels = ''.join(f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="2" fill="url(#ember)"/><rect x="{512-x-w}" y="{y}" width="{w}" height="{h}" rx="2" fill="url(#ember)"/>'
                     for x, y, w, h in [(190,238,38,36),(204,196,26,28),(216,164,18,22)])
    return f'''
  <circle cx="356" cy="124" r="58" fill="url(#sun)"/>
  <path d="M56 222 L148 156 L198 120 L236 70 L256 46 L278 70 L312 112 L360 146 L456 222 Z" fill="url(#rock)" stroke="#0b0b0b" stroke-width="3" stroke-linejoin="round"/>
  <path d="M256 46 L236 70 L222 96 L240 88 L252 104 L266 88 L286 100 L278 70 Z" fill="#fff"/>
  <path d="M236 70 L212 128 M278 70 L300 128 M198 120 L190 160 M312 112 L326 156" stroke="#fff" stroke-width="4" fill="none" stroke-linecap="round" opacity=".7"/>
  <rect x="244" y="124" width="24" height="164" fill="url(#dusk)"/>
  <polygon points="{pts(gate_left)}" fill="#fff" stroke="#0b0b0b" stroke-width="3" stroke-linejoin="round"/>
  <polygon points="{pts(gate_right)}" fill="#fff" stroke="#0b0b0b" stroke-width="3" stroke-linejoin="round"/>
  {orn}{panels}
  <rect x="70" y="250" width="64" height="38" fill="#fff" stroke="#0b0b0b" stroke-width="3"/><rect x="378" y="250" width="64" height="38" fill="#fff" stroke="#0b0b0b" stroke-width="3"/>
  <rect x="80" y="258" width="42" height="22" rx="2" fill="url(#ember)"/><rect x="390" y="258" width="42" height="22" rx="2" fill="url(#ember)"/>
  <path d="M60 252 h26 v-28 l-13 -16 l-13 16 z" fill="#fff" stroke="#0b0b0b" stroke-width="3"/><path d="M452 252 h-26 v-28 l13 -16 l13 16 z" fill="#fff" stroke="#0b0b0b" stroke-width="3"/>
  <path d="M60 300 Q256 278 452 300 L452 290 Q256 268 60 290 Z" fill="url(#gold)"/>
  <rect x="226" y="282" width="60" height="8" fill="#fff"/><rect x="216" y="290" width="80" height="8" fill="#fff"/>
  <text x="256" y="410" font-family="Inter" font-weight="800" font-style="italic" font-size="142" text-anchor="middle"
        fill="#fff" stroke="#000" stroke-width="4" paint-order="stroke" letter-spacing="-2">KAS</text>
  <path d="M60 452 Q250 394 462 410 Q300 412 72 470 Z" fill="#e02727"/>
  <path d="M96 470 Q280 426 460 432 Q300 440 104 482 Z" fill="#7ed321"/>'''

defs = '''<defs>
  <radialGradient id="bg" cx="50%" cy="38%" r="70%"><stop offset="0" stop-color="#262626"/><stop offset="1" stop-color="#050505"/></radialGradient>
  <linearGradient id="gold" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ffe9a3"/><stop offset=".45" stop-color="#e4a817"/><stop offset="1" stop-color="#a86b00"/></linearGradient>
  <radialGradient id="sun" cx="40%" cy="35%" r="70%"><stop offset="0" stop-color="#ffd84d"/><stop offset="1" stop-color="#f08a00"/></radialGradient>
  <linearGradient id="rock" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#c9d2dc"/><stop offset="1" stop-color="#5f6b78"/></linearGradient>
  <linearGradient id="dusk" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#2b1a10"/><stop offset=".6" stop-color="#f08a00"/><stop offset="1" stop-color="#ffcf4d"/></linearGradient>
  <linearGradient id="ember" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f6a21a"/><stop offset="1" stop-color="#c2410c"/></linearGradient>
</defs>'''

def svg(mode):
    if mode == 'any':   # sudut membulat + bingkai emas, latar transparan di luar sudut
        body = f'<rect x="14" y="14" width="484" height="484" rx="104" fill="url(#bg)" stroke="url(#gold)" stroke-width="14"/>{art()}'
    else:               # full-bleed untuk maskable dan apple-touch-icon: isi dikecilkan ke zona aman 80%
        scale = 0.78 if mode == 'maskable' else 0.9
        off = 256 * (1 - scale)
        body = f'<rect width="512" height="512" fill="url(#bg)"/><g transform="translate({off} {off}) scale({scale})">{art()}</g>'
    return f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512">{defs}{body}</svg>'

for mode in ('any', 'maskable', 'apple'):
    open(f'kas-{mode}.svg', 'w').write(svg(mode))
