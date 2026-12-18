import { z } from 'zod'
import type { Profile, ProfileType } from '../types'

export function hasProfileId(profile: Profile | null | undefined): profile is Profile & { id: string } {
  return typeof profile?.id === 'string' && /^[a-f0-9]{24}$/.test(profile.id)
}

const required = z.string().trim().min(1, 'Completa este campo')
export const newProfileSchema = z.object({
  type: z.enum(['company', 'self_employed'], { error: 'Elige sociedad o autónomo' }),
  name: required,
  taxId: required,
  address: required,
  postalCode: required,
  city: required,
  country: required,
  email: required.email('Introduce un correo válido'),
  defaultSeries: required,
})

export type NewProfile = z.infer<typeof newProfileSchema>

export function suggestedSeries(type: ProfileType, date = new Date()) {
  return (type === 'company' ? 'SOC-' : '') + date.getFullYear()
}
