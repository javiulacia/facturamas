import type { Config } from '../accounting/model'
import type { Profile } from '../types'

export type Answers = Partial<Record<string, string>>
export type Question = {
  id: string
  label: string
  hint?: string
  options?: [string, string][]
  type?: 'date' | 'text'
}
export type Rule = {
  model: string
  concept: string
  source: string
  status: 'Aplica' | 'Por confirmar' | 'No aplica'
  why: string
  missing?: string
  periods: string[]
  close?: string
}

export function defaults(profile: Profile, config?: Config): Answers {
  if (!config || (profile.type === 'company') !== (config.regime === 'company')) return {}
  const answers: Answers = {}
  if (config.activity?.trim()) answers.activity = config.activity.trim()
  if (config.regime === 'company') {
    const month = config.yearStart === 1 ? 12 : config.yearStart - 1
    if (Number.isInteger(month) && month >= 1 && month <= 12) {
      answers.close = new Date(Date.UTC(2026, month, 0)).toISOString().slice(5, 10)
    }
  } else if (config.regime === 'professional') answers.income = 'professional'
  else if (config.regime === 'objective') answers.income = 'modules'
  else if (['simplified', 'normal', 'nonmercantile'].includes(config.regime)) answers.income = 'business'
  return answers
}

const sede = 'https://sede.agenciatributaria.gob.es/Sede/'
const manual = sede + 'ayuda/manuales-videos-folletos/manuales-practicos/'
const guide = manual + 'folleto-actividades-economicas/'
const retention = guide + '7-otras-obligaciones-fiscales-retenciones/'
const incomeGuide = sede + 'irpf/retenciones-ingresos-cuenta-pagos-fraccionados/pagos-fraccionados.html'
const income2027 = sede + 'irpf/novedades-impuesto/novedades-normativa-2026.html'
const annualVat = sede + 'iva/regimenes-tributacion-iva/regimen-especial-declaracion-anual-pequenos-profesionales/funcionamiento-regimen-periodo-liquidacion-pagos-cuenta.html'
const vatGuide = sede + 'todas-gestiones/impuestos-tasas/iva/modelo-303-iva-autoliquidacion_/instrucciones-2026.html'

const models = {
  '100': ['Renta anual', guide + '3-impuesto-sobre-renta-personas-fisicas/3_8-declaracion-anual-renta.html'],
  '130': ['IRPF · Estimación directa', incomeGuide],
  '131': ['IRPF · Módulos', incomeGuide],
  '200': ['Impuesto sobre Sociedades', manual + 'manual-sociedades-2025/capitulo-01-cuestiones-generales/quienes-estan-obligados-presentar-declaracion-sociedades/obligados-declarar/sociedades-inactivas.html'],
  '202': ['Pago fraccionado de Sociedades', sede + 'todas-gestiones/impuestos-tasas/impuesto-sobre-sociedades/modelo-202-is-i_____resencia-territorio-fraccionado_/instrucciones/Instrucciones-para-2025.html'],
  '303': ['Autoliquidación del IVA', vatGuide],
  '390': ['Resumen anual del IVA', vatGuide],
  '111': ['Retenciones de trabajo y actividades', manual + 'guia-practica-cumplimentacion-modelo-censal-036/capitulo-09-retenciones-ingresos-cuenta/modelo-111.html'],
  '190': ['Resumen de trabajo y actividades', retention + '7_2-retenciones-ingresos-cuenta-rendimientos.html'],
  '115': ['Retenciones de alquileres', retention + '7_3-retenciones-arrendamiento-bienes-inmuebles-180.html'],
  '180': ['Resumen de alquileres', retention + '7_3-retenciones-arrendamiento-bienes-inmuebles-180.html'],
  '123': ['Retenciones del capital mobiliario', retention + '7_4-retenciones-capital-mobiliario-modelos-193.html'],
  '193': ['Resumen del capital mobiliario', retention + '7_4-retenciones-capital-mobiliario-modelos-193.html'],
  '216': ['Retenciones de no residentes', sede + 'no-residentes/irnr-sin-establecimiento-permanente/retenciones-irnr-sin-establecimiento-permanente/modelo-216.html'],
  '296': ['Resumen de no residentes', sede + 'no-residentes/irnr-sin-establecimiento-permanente/retenciones-irnr-sin-establecimiento-permanente/modelos-declaraciones-retenciones.html'],
  '347': ['Operaciones con terceros', guide + '8-declaraciones-informativas/8_2-declaracion-anual-operaciones-terceros-347.html'],
  '349': ['Operaciones intracomunitarias', guide + '5-impuesto-sobre-valor-anadido/5_9-operaciones-intracomunitarias.html'],
} as const

type Model = keyof typeof models
type Options = [string, string][]
type Decision = Pick<Rule, 'status' | 'why' | 'missing'>
const applies = (why: string): Decision => ({ status: 'Aplica', why })
const excluded = (why: string): Decision => ({ status: 'No aplica', why })
const pending = (why: string, missing?: string): Decision => ({ status: 'Por confirmar', why, missing })
const unknownPeriod = ['Por determinar']
const annual = ['Anual']
const quarters = ['1T', '2T', '3T', '4T']
const months = Array.from({ length: 12 }, (_, i) => String(i + 1).padStart(2, '0'))
const yesNo: Options = [['yes', 'Sí'], ['no', 'No']]
const frequency: Options = [['quarterly', 'Trimestral'], ['monthly', 'Mensual']]
const paid: Options = [['yes', 'Sí, en todos los períodos activos'], ['some', 'Solo en algunos períodos'], ['no', 'No']]
const periods = (choice?: string) => choice === 'quarterly' ? quarters : choice === 'monthly' ? months : unknownPeriod

// Only read an answer when the question is in scope. Hidden answers from a previous
// selection (e.g. direct assessment → modules) must not affect the current proposal.
function survey(profile: Profile, answers: Answers, config: Config | undefined, year: number) {
  const values: Answers = answers.territory === 'common'
    ? { ...defaults(profile, config), ...answers } : { territory: answers.territory }
  const fields: Question[] = []
  const rules: Rule[] = []
  function ask(id: string, label: string, options: Options, hint?: string) {
    fields.push({ id, label, options: [...options, ['unknown', 'No lo sé']], hint })
    return options.find(([key]) => key === values[id])?.[0]
  }
  const territory = ask('territory', '¿Dónde tributas por estas obligaciones?', [
    ['common', 'AEAT · Territorio común con IVA peninsular o balear'],
    ['foral', 'País Vasco, Navarra o tributación compartida'], ['other', 'Canarias, Ceuta, Melilla u otro ámbito'],
  ], 'El domicilio por sí solo no determina la administración competente.')
  const covered = territory === 'common'
  function add(model: Model, schedule: string[], decision: Decision, details?: Pick<Rule, 'close'> & { source?: string }) {
    const [concept, source] = models[model]
    const outcome = covered ? decision : pending(territory
      ? 'Ámbito fuera de cobertura. Revisa las competencias de cada administración.'
      : 'Falta confirmar si tributas exclusivamente en territorio común.', 'territory')
    rules.push({ model, concept, source, periods: schedule, ...outcome, ...details })
  }
  if (covered) {
    fields.push({ id: 'start', label: 'Alta fiscal de la actividad', type: 'date',
      hint: 'Usa la fecha censal, que puede diferir del inicio de la contabilidad. Déjala en blanco si la desconoces.' })
  }
  // An unconfirmed jurisdiction must never yield a positive or negative recommendation.
  const context = { year, ask, add, fields, values }
  if (profile.type === 'self_employed') individual(context)
  else company(context)
  const sii = iva(context, profile.type === 'self_employed')
  withholding(context)
  information(context, sii)
  return { fields: covered ? fields : fields.slice(0, 1), rules }
}

type Context = {
  year: number
  values: Answers
  fields: Question[]
  ask: (id: string, label: string, options: Options, hint?: string) => string | undefined
  add: (model: Model, schedule: string[], decision: Decision, details?: { close?: string; source?: string }) => void
}

function individual({ year, values, ask, add }: Context) {
  const social = ask('social', '¿Estuviste de alta en el RETA o por cuenta propia en el Régimen del Mar?', yesNo,
    'Basta un día en el ejercicio. El alta en Hacienda no acredita el alta en la Seguridad Social.')
  add('100', annual, social === 'yes' ? applies('El alta como autónomo obliga a declarar Renta con independencia del importe.')
    : social === 'no' ? pending('Sin esa alta hay que comprobar las demás rentas y requisitos personales para declarar.')
      : pending('Falta confirmar el alta en la Seguridad Social del ejercicio.', 'social'))

  const kind = ask('income', 'Actividad y régimen de IRPF', [
    ['professional', 'Profesional · Directa normal o simplificada'],
    ['business', 'Empresarial · Directa normal o simplificada'],
    ['farm', 'Agrícola, ganadera o forestal · Directa'], ['fishing', 'Pesquera · Directa'],
    ['modules', 'Empresarial · Módulos'], ['farmModules', 'Agrícola, ganadera o forestal · Módulos'],
    ['mixed', 'Varias actividades con distinto tratamiento'],
  ], values.activity ? 'Actividad contable de referencia · ' + values.activity
    + '. Revisa la propuesta, en especial si la actividad es agraria, forestal o pesquera.' : undefined)
  if (!kind || kind === 'mixed') {
    const review = pending(kind ? 'Revisa la obligación por cada actividad antes de descartar un pago.' : 'Falta el régimen de IRPF.', 'income')
    add('130', quarters, review)
    add('131', quarters, review)
    return
  }
  const objective = kind === 'modules' || kind === 'farmModules'
  const agricultural = kind === 'farm' || kind === 'farmModules'
  const assessRetention = agricultural || kind === 'professional'
  const retained = assessRetention ? ask('retained', '¿Al menos el 70 % de tus ingresos estuvo sujeto a retención o ingreso a cuenta?', [
    ...yesNo, ['varies', 'Varía según el período de inicio'],
  ], 'Usa el año natural anterior o, al iniciar la actividad, el período del pago. Mide ingresos, no cuotas retenidas.'
    + (agricultural ? ' Excluye subvenciones e indemnizaciones.' : '')) : undefined
  const newRegime = year === 2027 && ['professional', 'business'].includes(kind) && retained !== 'yes'
  const exception = newRegime ? ask('irpf2027', '¿Se da alguna de estas excepciones de 2027 para el modelo 130?', [
    ['exempt', 'En 2025, cifra neta inferior a 85.000 € y devolución total de los pagos'],
    ['automatic', 'Opción censal válida de cálculo y cargo automático por la AEAT'],
    ['no', 'Ninguna de las dos'],
  ], 'Para la primera, anualiza la cifra de 2025 si iniciaste entonces y verifica cuota diferencial negativa que cubra todos los anticipos. La segunda exige opción expresa.') : undefined

  let decision = applies((objective ? 'Módulos' : 'Estimación directa') + (assessRetention
    ? ' con menos del 70 % de ingresos sujetos a retención.' : ' con pagos a cuenta ordinarios.'))
  if (retained === 'yes') decision = excluded('Al menos el 70 % de los ingresos de esta actividad estuvo sujeto a retención.')
  else if (exception === 'exempt') decision = excluded('En 2025 se cumplen el límite inferior a 85.000 € y la condición de cuota negativa para 2027.')
  else if (exception === 'automatic') decision = excluded('La opción censal de cálculo por la AEAT sustituye la presentación del 130. Comprueba los cargos.')
  else if (assessRetention && retained !== 'no') decision = pending('Revisa el umbral del 70 % para esta actividad y período.', 'retained')
  else if (newRegime && !exception) decision = pending('Comprueba la exoneración y la opción censal de IRPF de 2027.', 'irpf2027')
  add('130', quarters, objective ? excluded('El perfil indica módulos, que se revisan en el 131.') : decision,
    newRegime ? { source: income2027 } : undefined)
  add('131', quarters, objective ? decision : excluded('El perfil indica estimación directa, que se revisa en el 130.'))
}

const installments = ['1P', '2P', '3P']
function company({ fields, values, ask, add, year }: Context) {
  const type = ask('corporate', '¿Cómo tributa la entidad en Sociedades?', [
    ['ordinary', 'Sociedad residente ordinaria, incluso inactiva'], ['other', 'Exención, grupo fiscal u otro caso especial'],
  ], values.activity ? 'Actividad contable de referencia · ' + values.activity : undefined)
  if (type !== 'ordinary') {
    const review = pending(type ? 'Revisa las exenciones o la posible tributación en grupo.' : 'Confirma el régimen de Sociedades.', 'corporate')
    add('200', annual, review)
    add('202', installments, review)
    return
  }
  fields.push({ id: 'close', label: 'Cierre fiscal (MM-DD)', type: 'text',
    hint: 'Ejemplo 06-30 para el 30 de junio. Revisa la fecha estatutaria aunque ya figure en la contabilidad.' })
  const close = values.close
  const day = year + '-' + close
  const valid = close && /^\d{2}-\d{2}$/.test(close) && Number.isFinite(Date.parse(day))
    && new Date(day).toISOString().slice(0, 10) === day
  add('200', annual, valid ? applies('Sociedad ordinaria con cierre ' + day + '. La inactividad no exime de declarar.')
    : pending('Confirma el día y mes de cierre para determinar el plazo.', 'close'), valid ? { close } : undefined)

  const advances = ask('advances', '¿Qué pagos fraccionados de Sociedades corresponden?', [
    ['large', 'Cifra de negocios superior a 6.000.000 €'], ['yes', 'Resulta ingreso en los tres pagos'],
    ['no', 'Ningún ingreso y no se supera el límite'], ['some', 'Revisar cada pago'],
    ['special', 'Excepción, empresa emergente u otro régimen especial'],
  ], 'Importe neto de los 12 meses anteriores al inicio del período. Para ejercicios no naturales con la modalidad del art. 40.3 comprueba el ejercicio en curso el día anterior a cada plazo.')
  const decision = (choice?: string, missing = 'advances') => {
    if (choice === 'large') return applies('La cifra neta supera 6.000.000 €. Se presenta incluso sin ingreso.')
    if (choice === 'yes') return applies('El cálculo del pago fraccionado da un importe a ingresar.')
    if (choice === 'no') return excluded('Sin ingreso y sin superar 6.000.000 € en los 12 meses de referencia.')
    if (choice === 'special') return pending('Revisa la exención o las condiciones del régimen especial antes de descartar los pagos.', missing)
    return pending('Falta contrastar el límite de cifra neta o si resulta ingreso en este pago.', missing)
  }
  if (advances === 'some') {
    installments.forEach((period, index) => {
      const field = 'advance' + period
      const choice = ask(field, '¿Hay ingreso o se supera el límite en ' + ['abril', 'octubre', 'diciembre'][index] + '?', yesNo)
      add('202', [period], choice === 'yes' ? applies('Hay ingreso o se supera el límite de 6.000.000 €.') : decision(choice, field))
    })
  } else add('202', installments, decision(advances))
}

function iva({ year, ask, add }: Context, personal: boolean) {
  const options: Options = [
    ['general', 'General o mixto con autoliquidaciones periódicas'],
    ['rent', 'Solo arrendamiento urbano con IVA'],
    ['exempt', 'Sin obligación de autoliquidación periódica en todo el año'],
  ]
  if (personal) options.push(['simplified', 'Solo simplificado o junto con arrendamiento urbano'])
  if (personal && year === 2027) options.push(['annual', 'REDA · Opción censal de declaración anual'])
  options.push(['special', 'Otro régimen o cambio durante el año'])
  const vat = ask('vat', 'Actividad y régimen de IVA', options,
    'Para “solo” cuenta las actividades con autoliquidación periódica. Una temporada sin ventas no equivale a una exención.')
  if (vat === 'exempt') {
    const no = excluded('Indicas que no hay obligación periódica de IVA en todo el año. Comprueba posibles operaciones aisladas del 309.')
    add('303', unknownPeriod, no)
    add('390', annual, no)
    return 'no'
  }
  if (vat === 'annual') {
    const review = pending('REDA 2027. Confirma los modelos de la declaración anual y del resumen. Los pagos a cuenta no son presentaciones.', 'vat')
    add('303', annual, review, { source: annualVat })
    add('390', annual, review, { source: annualVat })
    return 'no'
  }
  const ordinary = vat && vat !== 'special'
  const frequencyChoice = !ordinary ? undefined : vat === 'simplified' ? 'quarterly' :
    ask('vatPeriod', '¿Cada cuánto liquidas el IVA?', frequency, 'Consulta la periodicidad censal. No se deduce de tus facturas.')
  const monthly = frequencyChoice === 'monthly'
  const sii = monthly ? 'yes' : ask('sii', '¿Llevas los libros de IVA por el SII?', [...yesNo, ['partial', 'Solo parte del año']],
    'Suministro Inmediato de Información en la sede de la AEAT. Afecta al 390 y al 347.')
  if (!ordinary || !frequencyChoice) {
    const review = !ordinary ? pending('Revisa el régimen y posibles particularidades del IVA.', 'vat')
      : pending('Falta la periodicidad del IVA.', 'vatPeriod')
    add('303', unknownPeriod, review)
    add('390', annual, review)
    return sii
  }
  const simplified = vat === 'simplified' || (vat === 'rent' && !monthly)
  const schedule = periods(frequencyChoice)
  const regular = applies('Obligación ' + (monthly ? 'mensual con SII' : 'trimestral') + ' de IVA, incluso en períodos sin actividad.')
  if (simplified || sii === 'yes') {
    const last = ask('lastVat', '¿Tienes que presentar el último 303 del año?', yesNo,
      'Si cesaste antes, puede que debas presentar el 390 en lugar de completar ese último 303.')
    const exemption = simplified ? 'Trimestral en simplificado o alquiler urbano exclusivo' : 'Libros en el SII'
    if (last === 'yes') add('303', schedule, regular)
    else {
      add('303', schedule.slice(0, -1), last === 'no'
        ? pending('No corresponde el último 303. Comprueba en qué períodos seguías de alta.', 'lastVat') : regular)
      add('303', schedule.slice(-1), last === 'no' ? excluded('Indicas que no hay obligación en el último período.')
        : pending('Falta confirmar si hay obligación en el último período.', 'lastVat'))
    }
    add('390', annual, last === 'yes' ? excluded(exemption + ' y obligación en el último período. Completa la información anual en el 303.')
      : last === 'no' ? applies('La exoneración no opera si no corresponde el último 303 del año.')
        : pending('Falta comprobar si te corresponde el último 303 para aplicar la exoneración.', 'lastVat'))
  } else {
    add('303', schedule, regular)
    add('390', annual, sii === 'no' ? applies('IVA periódico fuera del SII y sin la excepción trimestral de simplificado o alquiler.')
      : pending('Verifica el alcance anual del SII antes de aplicar la exoneración.', 'sii'))
  }
  return sii
}

function periodic(schedule?: string, value?: string, question = 'withPeriod'): Decision {
  if (!schedule) return pending('Se han indicado operaciones. Confirma la periodicidad aplicable.', question)
  if (value === 'some') return pending('Solo hay operaciones en algunos períodos. Comprueba si hubo alguna declarable en este.')
  return applies('Has indicado operaciones declarables en todos los períodos activos con frecuencia ' + (schedule === 'monthly' ? 'mensual.' : 'trimestral.'))
}

function withholding({ ask, add }: Context) {
  const categories = [
    ['withholding', '111', '190', '¿Pagas nóminas, profesionales o premios sujetos a retención?',
      'Incluye rentas sujetas aunque la cuota sea cero. Son pagos a otros, no retenciones que te hacen tus clientes.'],
    ['rent', '115', '180', '¿Pagas alquiler urbano sujeto a retención?',
      'Comprueba excepciones como hasta 900 € anuales sin IVA por arrendador, vivienda de empleados o exención acreditada.'],
    ['capital', '123', '193', '¿Pagas dividendos, intereses u otras rentas del 123?',
      'Solo capital mobiliario sujeto a estos modelos. Excluye cuentas financieras, transmisiones de activos y seguros con modelo propio.'],
    ['nonresident', '216', '296', '¿Abonas rentas declarables de no residentes sin establecimiento permanente?',
      'Incluye los casos de declaración negativa. Revisa convenios, exenciones y exclusiones del 216 y 296.'],
  ] as const
  const responses = categories.map(([id, , , label, hint]) =>
    ask(id, label, id === 'withholding' ? [...paid, ['exempt', 'Solo rentas exentas declarables en el 190']] : paid, hint))
  const schedule = responses.some(value => value === 'yes' || value === 'some')
    ? ask('withPeriod', 'Periodicidad de las retenciones practicadas', frequency,
      'Normalmente trimestral. Mensual, entre otros casos, si el volumen del año anterior supera 6.010.121,04 €. Es independiente del IVA.') : undefined
  categories.forEach(([id, periodicModel, summary], index) => {
    const value = responses[index]
    const undecided = pending('Confirma si se han satisfecho rentas que deban declararse en este modelo.', id)
    const none = excluded('Indicas que no hay pagos declarables de esta categoría en el ejercicio.')
    const evenExempt = value === 'exempt'
    add(periodicModel, periods(schedule), evenExempt ? excluded('Solo has indicado rentas exentas que se informan en el 190.')
      : value === 'no' ? none : !value ? undecided : periodic(schedule, value))
    add(summary, annual, evenExempt ? applies('Indicas rentas exentas que deben incluirse en el 190.')
      : value === 'no' ? none : !value ? undecided : applies('Has indicado rentas declarables del ejercicio, aunque solo se paguen en algunos períodos.'))
  })
}

function information({ ask, add }: Context, sii?: string) {
  if (sii === 'yes') add('347', annual, excluded('SII durante el ejercicio por elección o por liquidación mensual. Las operaciones se informan en los libros.'))
  else {
    const third = ask('third', '¿Superas 3.005,06 € declarables con algún tercero en el año?', [
      ...yesNo, ['exception', 'Cobros por cuenta ajena u otro supuesto especial'],
    ], 'IVA incluido. Separa compras y ventas, excluye operaciones ya informadas con contenido coincidente y revisa las excepciones de módulos.')
    add('347', annual, third === 'no' ? excluded('Indicas que no superas el umbral en operaciones declarables ni estás en un caso especial.')
      : third !== 'yes' ? pending('Revisa importes, operaciones excluidas y umbrales especiales del 347.', 'third')
        : sii !== 'no' ? pending('Se supera el umbral. Comprueba el alcance del SII para el ejercicio.', 'sii')
          : applies('Indicas operaciones computables superiores a 3.005,06 € por tercero fuera del SII.'))
  }
  const eu = ask('eu', '¿Hay operaciones intracomunitarias declarables?', paid,
    'Incluye entregas, adquisiciones y servicios que deban figurar en el 349. No basta con tener un NIF-IVA.')
  if (eu !== 'yes' && eu !== 'some') {
    add('349', unknownPeriod, eu === 'no' ? excluded('Indicas que no hay operaciones intracomunitarias declarables.')
      : pending('Comprueba si existen operaciones que deban incluirse en el 349.', 'eu'))
    return
  }
  const schedule = ask('euPeriod', '¿Qué periodicidad corresponde al 349?', [...frequency, ['change', 'Cambio o trimestre truncado']],
    'Trimestral si las entregas y servicios intracomunitarios sin IVA no superan 50.000 € en el trimestre ni en ninguno de los cuatro anteriores. Si se supera, revisa el mes del cambio.')
  add('349', periods(schedule), schedule === 'change' ? pending('Al superar el límite durante un trimestre revisa el mes de cambio y la posible declaración truncada.', 'euPeriod')
    : periodic(schedule, eu, 'euPeriod'))
}

export function questions(profile: Profile, answers: Answers, config?: Config, year = 2026): Question[] {
  return survey(profile, answers, config, year).fields
}

export function evaluate(profile: Profile, answers: Answers, config?: Config, year = 2026): Rule[] {
  return survey(profile, answers, config, year).rules
}
