import { Component, lazy, Suspense, type ReactNode, useCallback, useMemo, type Dispatch, type MouseEvent } from 'react'
import { createPath, Router, Routes, Route, type Navigator, type To } from 'react-router-dom'
import { useEnabled } from '../assistant/model'
import type { DraftKind } from '../assistant/domain/documents'
import DashboardPage from '../pages/DashboardPage'
// Settings consumes section shortcuts on the first render.
import Settings, { type SettingsSection } from '../pages/Settings'
import type { Profile } from '../types'
import { TabContext } from './refresh'
import { blank, type Action, type Tab } from './tabs'
import { Launcher } from './Launcher'
import { accountingRoutes } from '../accounting/routes'

const Assistant = lazy(() => import('../assistant/Assistant'))
const InvoicesList = lazy(() => import('../pages/InvoicesList'))
const InvoiceForm = lazy(() => import('../pages/InvoiceForm'))
const BudgetsList = lazy(() => import('../pages/BudgetsList'))
const BudgetForm = lazy(() => import('../pages/BudgetForm'))
const InvoiceSchedulesPage = lazy(() => import('../pages/InvoiceSchedulesPage'))
const InvoiceScheduleForm = lazy(() => import('../pages/InvoiceScheduleForm'))
const AddressBookForm = lazy(() => import('../pages/AddressBookForm'))
const FinancePage = lazy(() => import('../pages/FinancePage'))
const ClientsPage = lazy(() => import('../pages/ClientsPage'))
const ContactsPage = lazy(() => import('../pages/ContactsPage'))
const FiscalCalendarPage = lazy(() => import('../pages/FiscalCalendarPage'))
const AccountingPage = lazy(() => import('../accounting/AccountingPage'))

// An error in one document must not unmount the other tabs or their drafts.
class PaneBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  render() {
    if (!this.state.failed) return this.props.children
    return <div role="alert">
      <p>No se pudo abrir esta vista. Guarda los cambios de las otras pestañas antes de recargar la aplicación.</p>
      <button type="button" className="mt-3 underline" onClick={() => this.setState({ failed: false })}>
        Volver a intentarlo
      </button>
    </div>
  }
}

interface PaneProps {
  tab: Tab
  active: boolean
  profile: Profile
  dispatch: Dispatch<Action>
  open: (path: string, duplicate?: boolean) => void
  reloadProfiles: () => void
  settingsSection?: SettingsSection
  calendarYear?: number
}

const href = (to: To) => typeof to === 'string' ? to : createPath(to)

// Each mounted router has its own location. Navigating inside one tab does
// not change useParams(), form state or scroll position in any other tab.
export function ViewPane({ tab, active, profile, dispatch, open, reloadProfiles, settingsSection, calendarYear }: PaneProps) {
  const { id, path, dirty } = tab
  const enabled = useEnabled(profile.id!)
  const assistant = (kind: DraftKind) => enabled && path === '/' + kind + '/new'
    ? () => dispatch({ type: 'open', path: '/assistant', input: { mode: kind } }) : undefined
  const report = useCallback((dirty: boolean, number?: string) => {
    dispatch({ type: 'report', id, dirty, number })
  }, [dispatch, id])
  const openCopy = (event: MouseEvent) => {
    if (!(event.metaKey || event.ctrlKey || event.button === 1)) return
    const link = (event.target as Element).closest('a')
    if (!link || link.origin !== location.origin || link.hasAttribute('download')) return
    event.preventDefault()
    open(link.pathname + link.hash, true)
  }
  const navigator = useMemo<Navigator>(() => ({
    createHref: href,
    go: delta => dispatch({ type: delta < 0 ? 'back' : 'forward' }),
    replace: to => {
      const target = href(to)
      // Saving returns to the existing list without the discard prompt used by Cancel.
      const toList = path.startsWith(target + '/') && target.split('/').length === 2
      dispatch({ type: toList ? 'return' : 'replace', id, path: target })
    },
    push: to => {
      const target = href(to)
      if (path.split('/').length > 2 && target.split('/')[1] === path.split('/')[1]) {
        if (dirty && !window.confirm('¿Descartar los cambios sin guardar?')) return
        if (target.split('/').length === 2) {
          dispatch({ type: 'return', id, path: target })
        } else {
          dispatch({ type: 'replace', id, path: target })
        }
      } else {
        open(target, target.endsWith('/new'))
      }
    },
  }), [dirty, dispatch, id, open, path])

  return (
    <section className="fm-scroll" role="tabpanel" id={'pane-' + id} aria-labelledby={'tab-' + id}
      onClickCapture={openCopy} onAuxClickCapture={openCopy} hidden={!active} tabIndex={0} data-path={path}>
      <TabContext.Provider value={{ active, report }}>
        <Router location={path} navigator={navigator}>
          <div className={'fm-document' + (path === '/dashboard' || path === blank ? '' : ' fm-page')} key={path}>
            <PaneBoundary>
              <Suspense fallback={<p role="status">Cargando vista…</p>}>
                <Routes>
                  <Route path="/assistant" element={<Assistant profile={profile} initial={tab.input?.mode}
                    review={(kind, draft) => dispatch({ type: 'open', path: '/' + kind + '/new', input: { draft } })} />} />
                  <Route path="/dashboard" element={<DashboardPage activeProfile={profile} />} />
                  <Route path="/invoices" element={<InvoicesList activeProfile={profile} />} />
                  <Route path="/budgets" element={<BudgetsList activeProfile={profile} />} />
                  <Route path="/invoice-schedules" element={<InvoiceSchedulesPage activeProfile={profile} />} />
                  <Route path="/contacts" element={<ContactsPage activeProfile={profile} />} />
                  <Route path="/clients" element={<ClientsPage activeProfile={profile} />} />
                  {['new', ':id/edit'].map(suffix => [
                    <Route key={'s' + suffix} path={'/invoice-schedules/' + suffix} element={<InvoiceScheduleForm activeProfile={profile}
                      aiDraft={tab.input?.draft?.schedule ? tab.input.draft : undefined} onAssistant={assistant('invoice-schedules')} />} />,
                    <Route key={'c' + suffix} path={'/clients/' + suffix} element={<AddressBookForm kind="clients" activeProfile={profile} />} />,
                    <Route key={'p' + suffix} path={'/contacts/' + suffix} element={<AddressBookForm kind="contacts" activeProfile={profile} />} />,
                  ])}
                  <Route path="/expenses" element={<FinancePage kind="expenses" profileId={profile.id!} />} />
                  <Route path="/bank-movements" element={<FinancePage kind="bank-movements" profileId={profile.id!} />} />
                  <Route path="/settings" element={<Settings activeProfile={profile} onProfileUpdated={reloadProfiles} settingsSection={settingsSection} />} />
                  <Route path="/fiscal-calendar" element={<FiscalCalendarPage activeProfile={profile} calendarYear={calendarYear} />} />
                  {accountingRoutes.map(route =>
                    <Route key={route} path={route} element={<AccountingPage profile={profile} />} />
                  )}
                  {(['create', 'view', 'edit'] as const).map(mode => {
                    const suffix = mode === 'create' ? 'new' : mode === 'edit' ? ':id/edit' : ':id'
                    const props = { activeProfile: profile, settings: profile, mode,
                      aiDraft: tab.input?.draft?.schedule ? undefined : tab.input?.draft }
                    return [
                      <Route key={'i' + mode} path={'/invoices/' + suffix} element={<InvoiceForm {...props} onAssistant={assistant('invoices')} />} />,
                      <Route key={'b' + mode} path={'/budgets/' + suffix} element={<BudgetForm {...props} onAssistant={assistant('budgets')} />} />,
                    ]
                  })}
                  <Route path={blank} element={<Launcher active={active} pick={open} />} />
                </Routes>
              </Suspense>
            </PaneBoundary>
          </div>
        </Router>
      </TabContext.Provider>
    </section>
  )
}
