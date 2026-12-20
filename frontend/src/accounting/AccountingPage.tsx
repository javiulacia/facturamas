import { useLocation } from 'react-router-dom'
import type { Profile } from '../types'
import { describe } from '../workspace/views'
import { Books } from './books'
import { Review, SourceReview } from './Review'
import { Setup, NewAccount } from './Setup'
import { NewEntry, EntryDetails } from './Journal'
import { Suppliers, NewSupplier, Purchases, Purchase } from './Purchases'
import { Settlements, Settlement } from './Settlements'
import { Reports } from './Reports'
import { Quarters } from './Quarters'
import { Assets, NewAsset, AssetDetail, Inventory, AdjustInventory, Deferrals, NewDeferral, ApplyDeferral } from './Assets'
import { YearEnd } from './YearEnd'
import { AnnualReports } from './AnnualReports'
import { CashVAT } from './CashVAT'
import { Modules } from './Modules'
import { SpecialPurchases } from './SpecialPurchases'
import './accounting.css'

function Page({ path }: { path: string }) {
  switch (path) {
    case '/accounting-setup': return <Setup />
    case '/accounting': return <Review />
    case '/special-purchase': return <SpecialPurchases />
    case '/cash-vat': return <CashVAT />
    case '/modules': return <Modules />
    case '/purchases': return <Purchases />
    case '/purchases/new': return <Purchase />
    case '/suppliers': return <Suppliers />
    case '/suppliers/new': return <NewSupplier />
    case '/settlements': return <Settlements />
    case '/journal/new': return <NewEntry />
    case '/journal': return <Reports mode="journal" />
    case '/balances': return <Reports mode="balances" />
    case '/balances/new': return <NewAccount />
    case '/registers': return <Reports mode="registers" />
    case '/quarters': return <Quarters />
    case '/year-end': return <YearEnd />
    case '/annual-reports': return <AnnualReports />
    case '/fixed-assets': return <Assets />
    case '/fixed-assets/new': return <NewAsset />
    case '/inventory': return <Inventory />
    case '/inventory/new': return <AdjustInventory />
    case '/deferrals': return <Deferrals />
    case '/deferrals/new': return <NewDeferral />
  }
  if (path.startsWith('/fixed-assets/')) return <AssetDetail />
  if (path.startsWith('/deferrals/')) return <ApplyDeferral />
  if (path.startsWith('/accounting/')) return <SourceReview />
  if (path.startsWith('/settlements/')) return <Settlement />
  if (path.startsWith('/quarters/')) return <Quarters />
  if (path.startsWith('/ledger')) return <Reports mode="ledger" />
  return <EntryDetails purchase={path.startsWith('/purchases/')} />
}

export default function AccountingPage({ profile }: { profile: Profile }) {
  const path = useLocation().pathname
  return <Books key={profile.id + path} profile={profile} title={describe({ path }).name} setup={path === '/accounting-setup'}>
    <Page path={path} />
  </Books>
}
