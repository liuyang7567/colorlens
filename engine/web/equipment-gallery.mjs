// Per-card SVGs use only authored geometry. Each one owns its paint servers,
// so filtering a card out never breaks another card's gradients.
let drawingId = 0;

function gradient(id, colours, direction = 'x2="0" y2="1"') {
  const stops = colours.map((colour, i) =>
    `<stop offset="${i / (colours.length - 1)}" stop-color="${colour}"/>`);
  return `<linearGradient id="${id}" ${direction}>${stops.join('')}</linearGradient>`;
}

const diagonal = 'x2="1" y2="1"';
const across = 'x2="1" y2="0"';
const finishes = `
  ${gradient('porcelain', ['#ffffff','#f1fcff','#d7ecf6','#b3d0e4'], diagonal)}
  ${gradient('edge', ['#f8ffff','#ffffff','#deeff8','#a5c3dd'])}
  ${gradient('shade', ['#c3e1f0','#8cadc8','#668cae'], diagonal)}
  ${gradient('ink', ['#487597','#183c5b','#102f48','#071e34'])}
  ${gradient('bezel', ['#7194ac','#234b6a','#0b263f','#326285'], across)}
  ${gradient('chrome', ['#476a89','#c9ebf9','#fff','#adccde','#5985a6','#30516e','#a2c6db'], across)}
  ${gradient('window', ['#226886','#0c3759','#0e2948'], diagonal)}
  <radialGradient id="ground">
    <stop stop-color="#092743" stop-opacity=".46"/>
    <stop offset=".62" stop-color="#23587f" stop-opacity=".25"/>
    <stop offset="1" stop-color="#477c9d" stop-opacity="0"/>
  </radialGradient>`;

// Open light booth with twin diffusers, a neutral surround and colour chips.
const booth = `
  <defs>
    ${gradient('hood', ['#78e7e8','#15b7b2','#008881','#045e71'])}
    ${gradient('wall', ['#5891ad','#c0e9f1','#ecffff','#aedbec'])}
    ${gradient('bench', ['#a2c9de','#f5ffff','#d4e8f3'],diagonal)}
  </defs>
  <ellipse cx="119" cy="136" rx="116" ry="21" fill="url(#ground)"/>
  <path d="M29 122v8q0 3 4 4l124 13q5 0 8-2l42-21v-9z" fill="url(#ink)"/>
  <path d="M23 30q0-5 6-7L76 9q4-1 10 0l125 11q6 1 6 7v90q0 5-6 8l-46 21-141-16z" fill="url(#shade)" stroke="#6d9dbb"/>
  <path d="M24 27 77 10q4-1 9-.5l125 11q5 1 3 2l-51 19z" fill="url(#porcelain)"/>
  <path d="m169 46 48-19v10l-48 20zm1 90 47-21v5l-47 22z" fill="#406c8f" opacity=".5"/>
  <path d="m182 57 23-10m-23 15 23-10m-23 15 23-10m-23 15 23-10m-23 15 23-10" fill="none" stroke="#446987" stroke-width="2.3" stroke-linecap="round"/>
  <g transform="matrix(1 .098 0 1 22 24)">
    <rect width="149" height="107" rx="5" fill="url(#edge)" stroke="#8cb1c7"/>
    <path d="M1 6Q1 1 6 1h137q5 0 5 5v16H1z" fill="url(#hood)"/>
    <path d="M2 4q1-3 6-3h134q5 0 5 4" stroke="#f7ffff" stroke-width="2" fill="none"/>
    <rect x="9" y="7" width="31" height="10" rx="2" fill="url(#window)" stroke="#8df3ed"/>
    <path d="M13 11h15m-15 3h8" stroke="#affffd" stroke-width="1.3"/>
    <path d="M51 12h73" stroke="#044f63" stroke-width="8" stroke-dasharray="9 4"/>
    <path d="M51 11h73" stroke="#dbffff" stroke-width="6" stroke-dasharray="9 4"/>
    <circle cx="136" cy="12" r="5" fill="url(#ink)" stroke="#b5fbfb"/>
    <path d="M2 4h94L68 21H2z" fill="white" opacity=".15"/>
    <rect x="7" y="24" width="135" height="75" rx="2" fill="#2b516d"/>
    <path d="M8 25h133v55H43L8 96z" fill="url(#wall)"/>
    <path d="m8 25 35 10v44L8 96z" fill="url(#shade)"/>
    <path d="m8 25 35 11h98V25z" fill="#56859f"/>
    <path d="M15 27h123m-109 5h109" stroke="#dcffff" stroke-width="3.6"/>
    <path d="M43 36h98v36L43 54z" fill="#fff" opacity=".27"/>
    <path d="M43 79h98v19H8v-2z" fill="url(#bench)"/>
    <path d="M39 86h80l-9 6H27z" fill="#688da7" opacity=".35"/>
    <g transform="matrix(1 0 -.21 1 58 60)">
      <rect x="-2" y="2" width="61" height="25" rx="2" fill="#6e879f"/>
      <rect width="61" height="25" rx="2" fill="#fcffff" stroke="#aecbda"/>
      <path d="M4 7h53M4 18h53" stroke="#244966" stroke-width="8" stroke-dasharray="9 2"/>
      <path d="M4 7h9" stroke="#ed7889" stroke-width="8"/>
      <path d="M15 7h9" stroke="#ffc05e" stroke-width="8"/>
      <path d="M26 7h9" stroke="#55d5bc" stroke-width="8"/>
      <path d="M37 7h9" stroke="#3aa7ed" stroke-width="8"/>
      <path d="M48 7h9" stroke="#7d61cd" stroke-width="8"/>
      <path d="M4 18h9" stroke="#dce5ec" stroke-width="8"/>
      <path d="M15 18h9" stroke="#9bbace" stroke-width="8"/>
      <path d="M26 18h9" stroke="#66839f" stroke-width="8"/>
      <path d="M37 18h9" stroke="#35617e" stroke-width="8"/>
    </g>
    <path d="M7 99h135" stroke="#fff" stroke-width="2"/>
  </g>`;

// A curved optical lid, a recessed grip and the angled display of a qPCR unit.
const cycler = `
  <defs>
    ${gradient('sapphire', ['#a6ebff','#4aaff3','#386fdf','#2846a3','#1b3976'])}
    ${gradient('hinge', ['#4d90ee','#284aa8','#102e70'], diagonal)}
  </defs>
  <ellipse cx="121" cy="134" rx="109" ry="23" fill="url(#ground)"/>
  <path d="M36 113v10q1 7 10 8l102 13q6 0 12-3l48-23v-10z" fill="url(#ink)"/>
  <path d="M30 56 96 26l111 12q7 2 8 11l-1 61q0 6-8 10l-49 23-126-24Z" fill="url(#shade)" stroke="#6b94b9"/>
  <path d="m169 100 35-16m-35 22 35-16m-35 22 35-16m-35 22 35-16m-35 22 35-16" stroke="#466c8d" stroke-width="2.7" stroke-linecap="round"/>
  <path d="M29 57q1-9 13-8l112 12q9 1 9 11l-1 63q0 10-13 8L39 129q-9-1-9-10z" fill="url(#porcelain)" stroke="#8baecb"/>
  <path d="M36 120q2 3 9 4l102 13q9 1 12-3" stroke="#a4c8de" fill="none" stroke-width="2"/>
  <path d="M29 67 162 82l53-22v6l-52 22L29 73z" fill="#436a8c"/>
  <path d="M29 55q-1-17 16-24L91 13q7-3 24-1l76 8q19 2 23 22l1 17-54 24L29 67z" fill="url(#hinge)" stroke="#4173b9"/>
  <path d="M33 42q3-8 14-12l44-17q7-3 24-1l76 8q10 1 13 5l-56 21z" fill="url(#sapphire)"/>
  <path d="M29 63V51q1-18 19-17l94 10q20 2 21 24v13L29 67z" fill="url(#sapphire)"/>
  <path d="M30 58v-6q0-18 18-18l93 10q20 2 21 24" fill="none" stroke="#bceeff" stroke-width="2"/>
  <path d="m52 31 46-17 61 6-51 20zm73 9 48-18 11 1-47 18z" fill="white" opacity=".32"/>
  <path d="M31 50q3-12 12-12l46 5-25 23-33-4z" fill="#beedff" opacity=".22"/>
  <path d="m62 61 67 8-3 8-58-7q-5-1-6-9Z" fill="#102f54"/>
  <path d="m62 60 67 8" stroke="#92caff" stroke-width="2" stroke-linecap="round"/>
  <path d="m55 79 75 8 11 39-3 5-91-11-2-4z" fill="#769bb8"/>
  <g transform="matrix(1 .116 -.19 1 54 77)">
    <rect width="87" height="40" rx="5" fill="url(#ink)" stroke="#a7cfe8" stroke-width="2"/>
    <rect x="5" y="5" width="60" height="30" rx="2" fill="url(#window)" stroke="#457399"/>
    <path d="M10 10v20h50M21 9v21m12-21v21m12-21v21M10 20h50" stroke="#5da4d0" opacity=".43" fill="none"/>
    <path d="M10 28C39 28 21 10 44 10h15" stroke="#69ffe2" stroke-width="2.1" fill="none"/>
    <path d="M10 29C49 29 32 16 51 16h8" stroke="#a4b4ff" stroke-width="2" fill="none"/>
    <path d="M5 5h42L19 35H5z" fill="white" opacity=".1"/>
    <circle cx="75" cy="14" r="5" fill="url(#bezel)" stroke="#84c5f4"/>
    <path d="M72 26h6m-6 4h6" stroke="#97d8ff" stroke-linecap="round" stroke-width="1.6"/>
  </g>`;

// Reader with its microplate carrier extended. One tile represents a well.
const reader = `
  <defs>
    ${gradient('lagoon', ['#75e6ed','#23b4c4','#067d92','#054466'])}
    <pattern id="plate" patternUnits="userSpaceOnUse" width="6" height="6">
      <circle cx="3" cy="3" r="2.6" fill="#176890" stroke="#e5ffff" stroke-width=".8"/>
      <circle cx="3" cy="3.6" r="1.6" fill="#62e3e1"/>
    </pattern>
  </defs>
  <ellipse cx="118" cy="123" rx="118" ry="27" fill="url(#ground)"/>
  <path d="M47 104v10q0 4 6 5l116 13 49-21v-11Z" fill="url(#ink)"/>
  <path d="M40 45 104 21l110 13q12 2 12 12v54q0 8-9 12l-48 18-129-16z" fill="url(#shade)" stroke="#7099b5"/>
  <path d="m183 53 43-15v40l-44 17z" fill="#124b66"/>
  <path d="M40 51q0-8 8-11l45-17q6-3 15-2l105 11q9 1 12 8l-48 20z" fill="url(#porcelain)" stroke="#93b5cc"/>
  <path d="m54 41 41-15 86 9-36 17z" fill="white" opacity=".62"/>
  <path d="M188 94 216 83m-28 17 28-11m-28 17 28-11m-28 17 28-11" fill="none" stroke="#567896" stroke-width="2.3" stroke-linecap="round"/>
  <g transform="matrix(1 .109 0 1 39 42)">
    <rect width="146" height="74" rx="9" fill="url(#edge)" stroke="#89acc6"/>
    <path d="M2 8q1-7 9-7h124q9 0 9 9" fill="none" stroke="white" stroke-width="2.4"/>
    <rect x="1" y="12" width="144" height="32" rx="4" fill="url(#lagoon)"/>
    <path d="M1 13h143M1 44h143" fill="none" stroke="#caffff" stroke-width="1.7"/>
    <rect x="10" y="21" width="99" height="22" rx="4" fill="#102e48" stroke="#4eb5cf" stroke-width="1.8"/>
    <rect x="14" y="25" width="91" height="17" rx="2" fill="#061b2e"/>
    <path d="m1 13 82 .2L70 21H10v11l-9 6z" fill="white" opacity=".28"/>
    <rect x="117" y="19" width="21" height="13" rx="2" fill="url(#window)" stroke="#a6f6ff"/>
    <path d="M121 23h12m-12 4h7" stroke="#86efff" stroke-width="1.5"/>
    <circle cx="127" cy="57" r="9" fill="url(#chrome)" stroke="#8baec6"/>
    <circle cx="127" cy="57" r="6.5" fill="url(#ink)" stroke="#fff"/>
    <path d="M124 54a4 4 0 1 0 6 0m-3-2v5" stroke="#94ecff" fill="none" stroke-width="1.5"/>
  </g>
  <path d="m6 111 47-30 93 9v9l-43 32-95-12z" fill="url(#bezel)"/>
  <path d="m6 111 46-32 94 10-43 34z" fill="url(#ink)" stroke="#456182" stroke-width="2"/>
  <path d="m9 112 93 11" stroke="#72d7e9" stroke-width="2.5"/>
  <g transform="matrix(1.06 .12 -.71 .52 58 81)">
    <rect y="7" width="76" height="52" rx="3" fill="#7aa8c2"/>
    <rect width="76" height="52" rx="3" fill="#c2f5ff" stroke="white" stroke-width="1.5"/>
    <rect width="72" height="48" transform="translate(2 2)" fill="url(#plate)"/>
    <path d="M3 2h21l9 48H12z" fill="white" opacity=".22"/>
  </g>`;

// The inverted microscope has its objectives below the stage. The illuminator
// and condenser hang from the rear arm above the slide.
const microscope = `
  <defs>
    ${gradient('violet', ['#c3bcff','#8b79ee','#6047bf','#422f92'])}
    ${gradient('lens', ['#8affff','#2fa4da','#6049b3','#121d38'], diagonal)}
  </defs>
  <ellipse cx="123" cy="140" rx="104" ry="18" fill="url(#ground)"/>
  <path d="m47 127 150-10v14l-33 16q-5 2-14 2l-96-9q-8-1-7-13z" fill="url(#ink)"/>
  <path d="m45 123 34-17 111 7q9 1 9 8v7l-37 17-112-10q-7-1-5-12z" fill="url(#shade)" stroke="#7196b1"/>
  <path d="m45 123 34-17 113 8 6 3-39 17z" fill="url(#porcelain)"/>
  <path d="m45 123 115 11v11L51 135q-8-1-6-12z" fill="url(#edge)"/>
  <path d="m54 128 28 3" stroke="#5a76b7" stroke-width="2"/>
  <path d="M173 119V49q1-9-10-10l-30-2V17l44 2q22 2 22 23v64q0 6-5 9l-16 7z" fill="url(#shade)" stroke="#7196b1"/>
  <path d="M162 120V48q0-11-15-12l-30-3V13l49 4q18 2 18 22v78l-9 9z" fill="url(#porcelain)" stroke="#8db3cd"/>
  <path d="M116 14 131 8l44 3q24 2 24 29l-15 5q0-24-17-26z" fill="url(#edge)" stroke="#91b3c7"/>
  <path d="M166 72V43q0-12-9-15" fill="none" stroke="#fff" stroke-width="3"/>
  <path d="m175 53 10 1 14-6v8l-14 6-10-1z" fill="url(#violet)"/>
  <path d="M103 14v21q12 6 29 0V14z" fill="url(#chrome)" stroke="#6286a2"/>
  <ellipse cx="117.5" cy="14" rx="14.5" ry="5.8" fill="url(#edge)" stroke="#658aa4"/>
  <ellipse cx="117.5" cy="14" rx="9" ry="3" fill="url(#bezel)"/>
  <path d="M104 24q12 5 27 0v8q-15 5-27 0z" fill="url(#violet)"/>
  <path d="M106 36v8l5 6v6q7 3 13 0v-6l5-6v-8z" fill="url(#ink)"/>
  <path d="M106 42q11 4 23 0" fill="none" stroke="#98bad5" stroke-width="2"/>
  <path d="M97 112v-16l20-6 28 6v21z" fill="url(#bezel)"/>
  <g transform="rotate(-23 112 96)">
    <rect x="91" y="75" width="12" height="23" rx="3" fill="url(#chrome)" stroke="#6b8ca7"/>
    <path d="M91 81h12" stroke="#426ae0" stroke-width="4"/>
  </g>
  <rect x="110" y="75" width="14" height="23" rx="3" fill="url(#chrome)" stroke="#567a9d"/>
  <path d="M110 82h14" stroke="#ffb65e" stroke-width="4"/>
  <g transform="rotate(22 123 96)">
    <rect x="131" y="76" width="12" height="22" rx="3" fill="url(#chrome)" stroke="#658aa4"/>
    <path d="M131 82h12" stroke="#17c6b8" stroke-width="4"/>
  </g>
  <ellipse cx="117" cy="97" rx="29" ry="6.6" fill="url(#bezel)" stroke="#152f50" stroke-width="2"/>
  <path d="M73 67v7l70 6 27-10v-7z" fill="url(#ink)"/>
  <path d="m73 67 26-10 71 6-26 11z" fill="url(#bezel)" stroke="#527597" stroke-width="1.3"/>
  <ellipse cx="117" cy="65" rx="14" ry="4" fill="#0a1d34"/>
  <path d="m93 66 15-6 34 3-16 6z" fill="#acf1ff" fill-opacity=".64" stroke="#bff7ff"/>
  <ellipse cx="117" cy="65" rx="7" ry="2.4" fill="#a688ff"/>
  <path d="m72 97 94 7 15-5v20l-32 14-97-10v-14z" fill="url(#shade)" stroke="#7092ab"/>
  <path d="m54 108 31-15 79 8 17-2-34 15z" fill="url(#porcelain)" stroke="#9abfd0"/>
  <path d="m52 108 96 6v19l-96-10z" fill="url(#edge)"/>
  <path d="m81 114 49 5v8l-49-5z" fill="url(#violet)"/>
  <path d="m166 110 11-4v15l-11 4z" fill="url(#bezel)"/>
  <circle cx="162" cy="118" r="15" fill="url(#bezel)" stroke="#365271"/>
  <circle cx="157" cy="119" r="13" fill="url(#ink)" stroke="#91b7d4" stroke-width="2"/>
  <circle cx="156" cy="119" r="8" fill="url(#violet)" stroke="#c4c3ff"/>
  <circle cx="154" cy="120" r="5" fill="url(#ink)"/>
  <path d="m46 67 16-6 25 24 2 16-18 9-14-11z" fill="url(#shade)" stroke="#6089a6"/>
  <path d="m41 72 17-6 19 22-7 15 16 8-16 13-22-5-4-21z" fill="url(#porcelain)" stroke="#82a6c1"/>
  <path d="M43 79 61 95l15-8-14-18z" fill="url(#violet)"/>
  <g transform="rotate(-39 59 66)">
    <rect x="53" y="26" width="17" height="48" rx="4" fill="url(#bezel)"/>
    <rect x="51" y="45" width="21" height="10" rx="1" fill="url(#chrome)"/>
    <rect x="51" y="24" width="21" height="13" rx="3" fill="url(#ink)"/>
    <ellipse cx="61.5" cy="25" rx="10.5" ry="4" fill="#0a2844" stroke="#6288ae"/>
    <ellipse cx="61.5" cy="25" rx="6.8" ry="2.5" fill="url(#lens)"/>
  </g>
  <g transform="rotate(-39 48 77)">
    <rect x="39" y="36" width="18" height="49" rx="4" fill="url(#bezel)"/>
    <rect x="37" y="57" width="22" height="10" rx="1" fill="url(#chrome)"/>
    <path d="M38 70h20" stroke="#937df4" stroke-width="3"/>
    <rect x="37" y="32" width="22" height="15" rx="3" fill="url(#ink)"/>
    <ellipse cx="48" cy="33" rx="11" ry="4.5" fill="#0a2844" stroke="#6288ae"/>
    <ellipse cx="48" cy="33" rx="7.2" ry="3" fill="url(#lens)"/>
  </g>`;

// Sample port and hinged arm of a benchtop colour meter.
const meter = `
  <defs>
    ${gradient('prism', ['#8063d7','#427aef','#00bcd7','#2bc18c','#ffc447','#ea6c5d'],across)}
  </defs>
  <ellipse cx="123" cy="130" rx="112" ry="23" fill="url(#ground)"/>
  <path d="M39 113v10l120 17 53-22v-10z" fill="url(#ink)"/>
  <path d="M36 74q0-15 16-21l44-20q9-4 19-3l75 8q27 3 28 34v30q0 12-10 16l-48 20z" fill="url(#shade)" stroke="#759dba"/>
  <path d="M41 60q4-5 11-7l44-20q10-4 19-3l75 8q12 1 18 9l-51 23-97 1z" fill="url(#porcelain)"/>
  <path d="M34 73q0-19 22-17l91 11q22 2 22 26v36q0 12-14 10L43 124q-9-1-9-11z" fill="url(#edge)" stroke="#91b6ce"/>
  <path d="M36 76q0-20 20-18l91 11q19 2 20 24" fill="none" stroke="#fff" stroke-width="2.7"/>
  <path d="m179 114 30-13m-30 19 30-13m-30 1 30-13m-30 1 30-13m-30 19 30-13" stroke="#4d7393" stroke-width="2.6" stroke-linecap="round"/>
  <path d="m114 42 38 2 10 11-20 4-29-6z" fill="#5c7d99"/>
  <path d="m157 58 13-35-7-3-74-8-14 35 7 5z" fill="url(#shade)" stroke="#486684"/>
  <g transform="matrix(1 .116 -.34 1 89 11)">
    <rect width="75" height="38" rx="5" fill="url(#ink)" stroke="#5e809c" stroke-width="1.4"/>
    <rect x="5" y="5" width="65" height="28" rx="2" fill="url(#window)" stroke="#6497ae"/>
    <rect x="10" y="10" width="25" height="17" rx="2" fill="#4dd9d3"/>
    <path d="M40 12h21m-21 5h13m-13 5h18" stroke="#b7edff" stroke-width="2"/>
    <path d="M40 28h23" stroke="url(#prism)" stroke-width="3"/>
    <path d="M6 5h50L32 32H6z" fill="white" opacity=".16"/>
  </g>
  <path d="m107 88 50 6v6l-50-6z" fill="url(#prism)"/>
  <path d="m112 105 18 2" stroke="#6588a5" stroke-width="3" stroke-linecap="round"/>
  <circle cx="147" cy="118" r="9" fill="url(#chrome)" stroke="#94afbd"/>
  <circle cx="147" cy="118" r="6" fill="url(#window)" stroke="#e9ffff"/>
  <ellipse cx="73" cy="94" rx="31" ry="32" fill="url(#bezel)" stroke="#6c96ad"/>
  <ellipse cx="66" cy="96" rx="31" ry="32" fill="url(#chrome)" stroke="#537391" stroke-width="1.4"/>
  <ellipse cx="64" cy="96" rx="26" ry="28" fill="url(#ink)" stroke="white" stroke-width="1.7"/>
  <ellipse cx="64" cy="96" rx="19" ry="21" fill="#0b2239" stroke="#799fb8" stroke-width="4"/>
  <ellipse cx="64" cy="96" rx="11" ry="13" fill="url(#window)"/>
  <path d="M55 94q2-8 8-9" stroke="#a1e3fb" stroke-width="2" stroke-linecap="round" fill="none"/>
  <path d="m64 133-24 11-15-4-3-46 10-6 7 39 25-5Z" fill="url(#shade)" stroke="#517397"/>
  <path d="m23 92 9 2 5 43 13 3-7 5-18-3z" fill="url(#ink)"/>
  <ellipse cx="32" cy="93" rx="10" ry="17" fill="url(#chrome)" stroke="#507698"/>
  <ellipse cx="26" cy="95" rx="9" ry="15" fill="url(#bezel)" stroke="#cce3f6"/>
  <circle cx="33" cy="136" r="4.5" fill="url(#chrome)"/>`;

const generic = `
  <ellipse cx="122" cy="130" rx="100" ry="21" fill="url(#ground)"/>
  <path d="M47 109v13l108 15 42-20v-12z" fill="url(#ink)"/>
  <path d="M42 49 91 27l103 12q11 1 11 10v60q0 7-7 10l-42 18-114-14z" fill="url(#shade)" stroke="#7d9ebd"/>
  <path d="m42 52 45-23q5-3 12-2l98 12q5 1 6 4l-46 21z" fill="url(#porcelain)" stroke="#aac1d9"/>
  <path d="m172 100 23-11m-23 18 23-11m-23 18 23-11m-23 18 23-11" stroke="#567493" stroke-width="3" stroke-linecap="round"/>
  <g transform="matrix(1 .123 0 1 40 47)">
    <rect width="124" height="77" rx="7" fill="url(#edge)" stroke="#81a9c4"/>
    <rect x="10" y="11" width="104" height="39" rx="5" fill="url(#ink)" stroke="#edfaff" stroke-width="2"/>
    <rect x="17" y="17" width="56" height="27" rx="3" fill="url(#window)" stroke="#6196c2"/>
    <path d="M18 17h40L31 44H18z" fill="white" opacity=".15"/>
    <circle cx="95" cy="30" r="13" fill="url(#chrome)"/>
    <circle cx="95" cy="30" r="9" fill="url(#ink)" stroke="#d9f0ff"/>
    <path d="M12 62h32" stroke="#7395b0" stroke-width="4" stroke-linecap="round"/>
  </g>`;

const instruments = [
  [/标准光源箱|对色灯箱/, 'booth', booth],
  [/荧光定量\s*PCR|qPCR/i, 'cycler', cycler],
  [/酶标仪|微孔板读数仪/, 'reader', reader],
  [/倒置(?:荧光)?显微镜/, 'microscope', microscope],
  [/台式色差仪/, 'meter', meter]
];

const symbols = {
  available: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M8 12l3 3 5-6',
  booked: 'M4 6h16v15H4zM4 10h16M8 3v5m8-5v5M8 15h3m3 0h2',
  using: 'M5 5h14v14H5zM8 12h2l2-4 2 8 2-4',
  maintenance: 'M20 4l-5 5-2-2 4-5a6 6 0 0 0-7 7l-7 8a2.8 2.8 0 0 0 4 4l8-7a6 6 0 0 0 5-10Z',
  retired: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M6 6l12 12',
  unknown: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M9 9a3 3 0 1 1 4.5 2.6Q12 12.5 12 14m0 3h.01',
  pin: 'M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 0 1 16 0Zm-5 0a3 3 0 1 1-6 0 3 3 0 1 1 6 0Z',
  features: 'M3 7l9-4 9 4-9 4-9-4Zm0 5 9 4 9-4M3 17l9 4 9-4',
  clock: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 7v5l3 2'
};

function part(tag, className, text, symbol) {
  const element = document.createElement(tag);
  element.className = className;
  if (symbol) element.innerHTML = `<svg class="eg-icon" viewBox="0 0 24 24" fill="none"
    stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"
    aria-hidden="true" focusable="false"><path d="${symbols[symbol]}"/></svg>`;
  if (text) element.append(text);
  return element;
}

// Status comes from the ledger. A reservation alone never implies use.
function cardStatus({status, schedule}) {
  if (status === 'maintenance') return ['maintenance', '维护中', '暂停预约'];
  if (status === 'retired') return ['retired', '已退役', '已停止预约'];
  if (status !== 'available') return ['unknown', '状态未知', '请刷新设备'];
  if (schedule?.in_use === true) return ['using', '使用中', '台账已登记开始，尚未归还'];
  if (schedule?.active === true) return ['booked', '预约中', '当前为已预约时段'];
  if (schedule?.active === false && schedule.in_use === false) return ['available', '可预约', '设备开放预约'];
  return ['unknown', '排期待查', '请刷新设备'];
}

function illustration(name, prefix) {
  // Device codes can be reused in independent workspaces.
  const [,kind,drawing] = instruments.find(([pattern]) => pattern.test(name)) || [null,'generic',generic];
  const art = part('div', 'eg-visual eg-extra');
  art.dataset.instrument = kind;
  const svg = `<svg class="eg-instrument" viewBox="0 0 240 160" aria-hidden="true" focusable="false"
    xmlns="http://www.w3.org/2000/svg"><defs>${finishes}</defs>${drawing}</svg>`;
  art.innerHTML = svg.replaceAll('id="', `id="${prefix}`).replaceAll('url(#', `url(#${prefix}`);
  return art;
}

export function equipmentThumbnail(name) {
  return illustration(name, `eg-detail-${++drawingId}-`).querySelector("svg.eg-instrument");
}

const halfHour = 30 * 60000;
const validTime = value => Number.isSafeInteger(value) && value > 0 && value <= 8640000000000000 - halfHour;
const twoDigits = n => String(n).padStart(2, '0');
const clock = date => `${twoDigits(date.getHours())}:${twoDigits(date.getMinutes())}`;
function dayLabel(date, now) {
  if (date.toDateString() === now.toDateString()) return '今天';
  const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  if (date.toDateString() === tomorrow.toDateString()) return '明天';
  return `${date.getMonth()+1}月${date.getDate()}日`;
}

// next_free is the start of the first complete half hour in the 14-day grid.
// next_booking is a separate start time, never the end of the available slot.
function nextSlot(device, showAvailability, reason) {
  const slot = part('div', 'eg-slot eg-extra');
  const {next_free: free, next_booking: booking} = device.schedule || {};
  const now = new Date();
  slot.append(part('span', 'eg-caption', showAvailability ? '最近可约' : '预约状态', 'clock'));
  if (!showAvailability) {
    slot.append(part('span', 'eg-unavailable', reason));
  } else if (free === null) {
    slot.append(part('span', 'eg-unavailable', '14 天内无半小时空档'));
  } else if (!validTime(free) || free < +now) {
    slot.append(part('span', 'eg-unavailable', '请刷新排期'));
  } else {
    const start = new Date(free), end = new Date(free + halfHour);
    const until = start.toDateString() === end.toDateString() ? clock(end) : '次日 ' + clock(end);
    const time = part('time', 'eg-time', `${dayLabel(start, now)} ${clock(start)}–${until}`);
    time.dateTime = start.toISOString();
    slot.append(time);
  }
  if (showAvailability && validTime(booking) && booking > +now) {
    const date = new Date(booking);
    slot.title = `下次预约开始于${dayLabel(date, now)} ${clock(date)}（本地时间）`;
  }
  return slot;
}

export function enhanceEquipmentCard(card, device) {
  const heading = card.querySelector('h3'), location = card.querySelector('p'), view = card.querySelector('button');
  if (!heading || !location || !view) return;
  const prefix = `eg-${++drawingId}-`;
  const demo = window.desktopLab?.demo === true;
  const [state, label, reason] = cardStatus(device);
  const visual = illustration(device.name, prefix);
  const badge = part('span', 'eg-state', label, state);
  badge.dataset.state = state;
  badge.title = reason;
  visual.append(badge);
  if (demo) visual.append(part('span', 'eg-demo', '模拟设备'));

  // Keep the original heading, location paragraph and the wired button as
  // direct children for selection, keyboard focus and the compact switcher.
  for (const previous of card.querySelectorAll(':scope > .eg-extra')) previous.remove();
  card.classList.add('eg-card');
  heading.classList.add('eg-title');
  heading.id ||= prefix + 'title';
  const showAvailability = device.status === 'available' && state !== 'unknown';
  const slot = nextSlot(device, showAvailability, reason);
  badge.id = heading.id + '-state';
  slot.id = heading.id + '-slot';
  if (!view.hasAttribute('aria-describedby')) {
    view.setAttribute('aria-describedby', [heading.id, badge.id, slot.id].join(' '));
  }
  view.textContent = showAvailability ? '查看 / 预约' : '查看详情';
  view.classList.add('eg-open');
  location.classList.add('eg-meta');
  const place = part('span', 'eg-place', device.location?.trim() || '未登记位置');
  const model = part('span', 'eg-model', '型号 ' + (device.model?.trim() || '未填写'));
  place.title = place.textContent;
  model.title = model.textContent;
  location.replaceChildren(part('span', 'eg-pin', '', 'pin'), place, model);

  const notes = device.notes?.trim() || '';
  const features = demo ? notes.replace(/\s*·\s*模拟设备$/, '') : notes;
  const info = part('div', 'eg-features eg-extra', '', 'features');
  const summary = part('span', 'eg-summary', features || '未填写设备说明');
  summary.title = summary.textContent;
  info.append(summary);
  heading.before(visual);
  view.before(info, slot);
}
