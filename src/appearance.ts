import type { AppearanceSettings } from "./types";

const svgUri = (svg: string) =>
  `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;

export interface WallpaperPreset {
  id: string;
  name: string;
  dark: boolean;
  bg: string;
}

export interface SolidSwatch {
  id: string;
  color: string;
  dark: boolean;
  label: string;
}

export const WALLPAPERS: WallpaperPreset[] = [
  {
    id: "warm-horizon",
    name: "暖阳地平线",
    dark: false,
    bg: svgUri(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 500" preserveAspectRatio="xMidYMid slice">
      <defs>
        <linearGradient id="sky" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="#FF8C00"/>
          <stop offset="45%" stop-color="#FFD9A0"/>
          <stop offset="100%" stop-color="#4A86E8"/>
        </linearGradient>
        <radialGradient id="sun" cx="22%" cy="18%" r="48%">
          <stop offset="0%" stop-color="#FF6D00" stop-opacity="0.95"/>
          <stop offset="55%" stop-color="#FFB74D" stop-opacity="0.65"/>
          <stop offset="100%" stop-color="#FFE0B2" stop-opacity="0"/>
        </radialGradient>
        <linearGradient id="p1" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#FFFDF8" stop-opacity="0.88"/>
          <stop offset="100%" stop-color="#E8F0F8" stop-opacity="0.55"/>
        </linearGradient>
        <linearGradient id="p2" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#FFF7DC" stop-opacity="0.72"/>
          <stop offset="100%" stop-color="#F7C79F" stop-opacity="0.45"/>
        </linearGradient>
      </defs>
      <rect width="800" height="500" fill="url(#sky)"/>
      <rect width="800" height="500" fill="url(#sun)"/>
      <polygon points="440,500 660,115 860,500" fill="url(#p1)" opacity="0.68"/>
      <polygon points="-40,500 185,180 420,500" fill="url(#p1)" opacity="0.78"/>
      <polygon points="140,500 415,155 690,500" fill="url(#p2)" opacity="0.9"/>
    </svg>`),
  },
  {
    id: "monterey-dusk",
    name: "蒙特雷暮色",
    dark: true,
    bg: svgUri(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 500" preserveAspectRatio="xMidYMid slice">
      <defs>
        <linearGradient id="bg" x1="0" y1="0" x2="0.4" y2="1">
          <stop offset="0%" stop-color="#1D0336"/>
          <stop offset="55%" stop-color="#4A0A7A"/>
          <stop offset="100%" stop-color="#7622BA"/>
        </linearGradient>
        <linearGradient id="w1" x1="0" y1="0" x2="1" y2="0.6">
          <stop offset="0%" stop-color="#5B24C2"/>
          <stop offset="100%" stop-color="#E54FC7"/>
        </linearGradient>
        <linearGradient id="w2" x1="0" y1="0" x2="1" y2="0.4">
          <stop offset="0%" stop-color="#7B4DFF"/>
          <stop offset="100%" stop-color="#EA7FF2"/>
        </linearGradient>
        <linearGradient id="w3" x1="0" y1="0" x2="1" y2="0.3">
          <stop offset="0%" stop-color="#A682FF"/>
          <stop offset="100%" stop-color="#F6B4F4"/>
        </linearGradient>
      </defs>
      <rect width="800" height="500" fill="url(#bg)"/>
      <path d="M0,290 C220,340 430,190 800,120 L800,500 L0,500 Z" fill="url(#w1)" opacity="0.88"/>
      <path d="M0,360 C250,410 470,255 800,210 L800,500 L0,500 Z" fill="url(#w2)" opacity="0.82"/>
      <path d="M0,430 C270,450 510,330 800,305 L800,500 L0,500 Z" fill="url(#w3)" opacity="0.72"/>
    </svg>`),
  },
  {
    id: "ventura-glow",
    name: "文图拉流光",
    dark: true,
    bg: svgUri(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 500" preserveAspectRatio="xMidYMid slice">
      <defs>
        <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#0D47C4"/>
          <stop offset="100%" stop-color="#2D7CF6"/>
        </linearGradient>
        <radialGradient id="dune" cx="44%" cy="34%" r="72%">
          <stop offset="0%" stop-color="#FFD24C"/>
          <stop offset="46%" stop-color="#FF8A3D"/>
          <stop offset="100%" stop-color="#F44369"/>
        </radialGradient>
        <radialGradient id="rim" cx="48%" cy="48%" r="55%">
          <stop offset="0%" stop-color="#FFE57F" stop-opacity="0.75"/>
          <stop offset="100%" stop-color="#FF5252" stop-opacity="0"/>
        </radialGradient>
      </defs>
      <rect width="800" height="500" fill="url(#sky)"/>
      <path d="M-60,520 C110,120 430,90 860,410 L860,520 Z" fill="url(#dune)"/>
      <path d="M-10,520 C160,180 430,175 810,470 L810,520 Z" fill="url(#rim)"/>
    </svg>`),
  },
  {
    id: "aurora-teal",
    name: "极光碧影",
    dark: true,
    bg: svgUri(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 500" preserveAspectRatio="xMidYMid slice">
      <defs>
        <linearGradient id="sky" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="#03161B"/>
          <stop offset="55%" stop-color="#063742"/>
          <stop offset="100%" stop-color="#0B5F61"/>
        </linearGradient>
        <linearGradient id="a1" x1="0" y1="1" x2="1" y2="0">
          <stop offset="0%" stop-color="#0D6E6E"/>
          <stop offset="100%" stop-color="#48D4A8"/>
        </linearGradient>
        <linearGradient id="a2" x1="0" y1="1" x2="1" y2="0">
          <stop offset="0%" stop-color="#19B39E"/>
          <stop offset="100%" stop-color="#7FF0CE"/>
        </linearGradient>
      </defs>
      <rect width="800" height="500" fill="url(#sky)"/>
      <path d="M-40,340 C160,290 360,360 560,210 C670,130 750,125 840,145 L840,520 L-40,520 Z" fill="url(#a1)" opacity="0.72"/>
      <path d="M-40,420 C210,360 390,410 610,275 C700,220 770,215 840,225 L840,520 L-40,520 Z" fill="url(#a2)" opacity="0.82"/>
    </svg>`),
  },
  {
    id: "prism-ribbon",
    name: "棱镜丝带",
    dark: false,
    bg: svgUri(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 500" preserveAspectRatio="xMidYMid slice">
      <defs>
        <linearGradient id="r0" x1="0" y1="0" x2="1" y2="0.4">
          <stop offset="0%" stop-color="#F7C2D5"/>
          <stop offset="50%" stop-color="#F8D8B9"/>
          <stop offset="100%" stop-color="#F5CBE6"/>
        </linearGradient>
        <linearGradient id="r1" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%" stop-color="#FF9E6D"/>
          <stop offset="55%" stop-color="#FFD08A"/>
          <stop offset="100%" stop-color="#F5B48E"/>
        </linearGradient>
        <linearGradient id="r2" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%" stop-color="#FFB6A1"/>
          <stop offset="55%" stop-color="#F7CEBA"/>
          <stop offset="100%" stop-color="#C9C5F5"/>
        </linearGradient>
        <linearGradient id="r3" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%" stop-color="#A8BEF8"/>
          <stop offset="100%" stop-color="#C5D4FB"/>
        </linearGradient>
      </defs>
      <rect width="800" height="500" fill="url(#r0)"/>
      <path d="M-20,120 C220,155 470,65 820,130 L820,300 C500,255 240,340 -20,285 Z" fill="url(#r1)" opacity="0.88"/>
      <path d="M-20,235 C210,275 480,195 820,255 L820,400 C510,360 220,425 -20,370 Z" fill="url(#r2)" opacity="0.82"/>
      <path d="M-20,335 C240,375 510,315 820,375 L820,520 L-20,520 Z" fill="url(#r3)" opacity="0.72"/>
    </svg>`),
  },
  {
    id: "midnight-nebula",
    name: "午夜星云",
    dark: true,
    bg: svgUri(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 500" preserveAspectRatio="xMidYMid slice">
      <defs>
        <radialGradient id="n1" cx="26%" cy="22%" r="55%">
          <stop offset="0%" stop-color="#1A45B5" stop-opacity="0.85"/>
          <stop offset="100%" stop-color="#070B19" stop-opacity="0"/>
        </radialGradient>
        <radialGradient id="n2" cx="76%" cy="18%" r="42%">
          <stop offset="0%" stop-color="#0E8B6D" stop-opacity="0.65"/>
          <stop offset="100%" stop-color="#070B19" stop-opacity="0"/>
        </radialGradient>
        <radialGradient id="n3" cx="62%" cy="76%" r="52%">
          <stop offset="0%" stop-color="#7622C9" stop-opacity="0.82"/>
          <stop offset="100%" stop-color="#0C0F24" stop-opacity="0"/>
        </radialGradient>
      </defs>
      <rect width="800" height="500" fill="#070B18"/>
      <rect width="800" height="500" fill="url(#n1)"/>
      <rect width="800" height="500" fill="url(#n2)"/>
      <path d="M-20,360 C230,275 490,260 820,175 L820,520 L-20,520 Z" fill="#18123A" opacity="0.72"/>
      <rect width="800" height="500" fill="url(#n3)"/>
    </svg>`),
  },
  {
    id: "mist-pastel",
    name: "薄雾柔彩",
    dark: false,
    bg: `radial-gradient(62% 58% at 14% 16%, rgba(255, 198, 224, 0.78) 0%, transparent 72%),
         radial-gradient(58% 58% at 86% 18%, rgba(182, 212, 255, 0.80) 0%, transparent 72%),
         radial-gradient(60% 56% at 18% 86%, rgba(255, 240, 184, 0.72) 0%, transparent 70%),
         radial-gradient(62% 56% at 82% 84%, rgba(188, 242, 206, 0.74) 0%, transparent 70%),
         linear-gradient(135deg, #F6F8FC 0%, #F4F5F9 100%)`,
  },
];

export const SOLID_SWATCHES: SolidSwatch[] = [
  { id: "solid-white", color: "#FFFFFF", dark: false, label: "纯白" },
  { id: "solid-sage", color: "#F3F5F2", dark: false, label: "米青灰" },
  { id: "solid-mist", color: "#E4EAF0", dark: false, label: "雾灰蓝" },
  { id: "solid-ice", color: "#D7E7FC", dark: false, label: "冰川蓝" },
  { id: "solid-blush", color: "#F9E4EC", dark: false, label: "樱雾粉" },
  { id: "solid-mint", color: "#D6F3DF", dark: false, label: "薄荷绿" },
  { id: "solid-lavender", color: "#EAE5F9", dark: false, label: "柔薰衣草" },
  { id: "solid-slate", color: "#1E2836", dark: true, label: "深岩蓝" },
  { id: "solid-navy", color: "#0F1A2B", dark: true, label: "午夜蓝" },
  { id: "solid-forest", color: "#10261E", dark: true, label: "深墨绿" },
  { id: "solid-plum", color: "#221938", dark: true, label: "暮紫黑" },
  { id: "solid-carbon", color: "#16181B", dark: true, label: "碳墨黑" },
];

export function isHexDark(hex: string): boolean {
  const c = hex.replace("#", "");
  if (c.length < 6) return false;
  const r = parseInt(c.slice(0, 2), 16);
  const g = parseInt(c.slice(2, 4), 16);
  const b = parseInt(c.slice(4, 6), 16);
  return 0.299 * r + 0.587 * g + 0.114 * b < 135;
}

export function resolveBackgroundStyle(
  appearance: AppearanceSettings
): React.CSSProperties {
  const opacity = Math.max(0, Math.min(1, appearance.bgIntensity / 100));
  if (appearance.bgType === "preset") {
    const wp =
      WALLPAPERS.find((w) => w.id === appearance.bgId) ?? WALLPAPERS[6];
    return {
      background: wp.bg,
      backgroundSize: "cover",
      backgroundPosition: "center",
      opacity,
    };
  }
  if (appearance.bgType === "solid") {
    const sw =
      SOLID_SWATCHES.find((s) => s.id === appearance.bgId) ?? SOLID_SWATCHES[1];
    return { background: sw.color, opacity };
  }
  if (appearance.bgType === "custom-solid") {
    return { background: appearance.bgValue || "#F3F5F2", opacity };
  }
  if (appearance.bgType === "custom-img" && appearance.bgValue) {
    return {
      backgroundImage: `url("${appearance.bgValue}")`,
      backgroundSize: "cover",
      backgroundPosition: "center",
      opacity,
    };
  }
  return { background: "#F3F5F2", opacity };
}

export function applyAppearanceClasses(appearance: AppearanceSettings) {
  const root = document.documentElement;
  root.classList.toggle("dark", appearance.isDark);
  root.classList.toggle("liquid-glass", appearance.liquidGlass);
  root.classList.toggle("has-bg", appearance.bgIntensity > 0);
  root.style.setProperty(
    "--rp-glass-alpha",
    (appearance.glassOpacity / 100).toFixed(2)
  );
}
