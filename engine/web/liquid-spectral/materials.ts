import type { GlassOptics } from '@/components/liquid-glass/glass-layer'

type Material = { label: string; blur: number; tint: number; optics: GlassOptics }

export const materials = {
  crystal: {
    label: 'Crystal Glass',
    blur: 0,
    tint: .28,
    optics: { bendMode: 'bezel', refraction: 1.45, bendDepth: .45, dispersion: .26, borderColor: '#ffffff', borderAlpha: .57, light: .7, cursorLight: true },
  },
  frosted: {
    label: 'Frosted Glass',
    blur: 8,
    tint: .73,
    optics: { refraction: .83, borderColor: '#ffffff', borderAlpha: .42, saturation: 1.2, light: .3 },
  },
  spectral: {
    label: 'Spectral Glass',
    blur: 2.5,
    tint: .54,
    optics: { bendMode: 'bezel', refraction: 1.38, bendDepth: .55, dispersion: .46, tintColor: '#d9eef0', borderColor: '#f2ffff', borderAlpha: .57, light: .7, cursorLight: true, dark: { tintColor: '#1b3542' } },
  },
} satisfies Record<string, Material>

export type MaterialName = keyof typeof materials

export const softwareGlassPixelScale = .5

export const workspaceOptics = Object.fromEntries(
  Object.entries(materials).map(([name,material])=>[name,{
    ...material.optics,
    tintColor:undefined,
    cursorLight:false,
    dark:{tint:.76,tintColor:'#20323f',borderColor:'#b4d4dc',borderAlpha:.25}
  }])
) as Record<MaterialName,GlassOptics>

export const controlGlass = {
  blur: 2,
  tint: .14,
  softwarePixelScale: softwareGlassPixelScale,
  optics: {
    bendMode: 'bezel',
    refraction: 1.36,
    bendDepth: .48,
    dispersion: .34,
    borderColor: '#eaffff',
    borderAlpha: .82,
    rimShine: .68,
    light: .82,
    cursorLight: false,
    mirror: 0,
    shadow: .35,
    dark: {tint:.12,tintColor:'#75bbbc',borderColor:'#b9e5e1',borderAlpha:.64}
  }
} satisfies Omit<Material,'label'> & { softwarePixelScale: number }
