import type { Profile } from '../types'
import { Books } from './books'
import { Setup } from './Setup'
import './accounting.css'

export default function AccountingSettings({ profile }: { profile: Profile }) {
  return <Books profile={profile} title="Configuración contable" setup embedded>
    <Setup />
  </Books>
}
