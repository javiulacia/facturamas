// Reviewed 2026-12-23. See PLAZOS_AEAT.md for primary sources and renewal checks.
// Each edition uses the year of FILING. January covers December and Q4 of the
// previous tax year. The month's first day is the start unless stated otherwise.
type Day = `${number}-${number}`
type Filing = [to: Day, debit: Day]
type Months<T> = [T, T, T, T, T, T, T, T, T, T, T, T]
type Quarters = [q4Previous: Filing, q1: Filing, q2: Filing, q3: Filing]

export interface Calendar {
  income: [from: Day, to: Day, debit: Day]
  companies: Filing
  advances: [april: Filing, october: Filing, december: Filing]
  withholding: Quarters
  instalmentsAndVat: Quarters
  monthlyWithholding: Months<Filing>
  monthlyVat: Months<Filing>
  annualWithholding: Day
  annualVat: Day
  thirdParties: Day
  intraCommunity: Months<Day>
  nationalHolidays: Day[]
}

export const calendars: Partial<Record<number, Calendar>> = {
  2026: {
    income: ['04-08', '06-30', '06-25'],
    companies: ['07-27', '07-22'],
    advances: [['04-20', '04-15'], ['10-20', '10-15'], ['12-21', '12-16']],
    withholding: [['01-20', '01-15'], ['04-20', '04-15'], ['07-20', '07-15'], ['10-20', '10-15']],
    instalmentsAndVat: [['01-30', '01-27'], ['04-20', '04-15'], ['07-20', '07-15'], ['10-20', '10-15']],
    monthlyWithholding: [
      ['01-20', '01-15'], ['02-20', '02-17'], ['03-20', '03-16'], ['04-20', '04-15'],
      ['05-20', '05-15'], ['06-22', '06-17'], ['07-20', '07-15'], ['08-20', '08-17'],
      ['09-21', '09-16'], ['10-20', '10-15'], ['11-20', '11-17'], ['12-21', '12-16'],
    ],
    monthlyVat: [
      ['01-30', '01-27'], ['03-02', '02-25'], ['03-30', '03-25'], ['04-30', '04-27'],
      ['06-01', '05-27'], ['06-30', '06-25'], ['07-30', '07-27'], ['08-31', '08-26'],
      ['09-30', '09-25'], ['10-30', '10-27'], ['11-30', '11-25'], ['12-30', '12-24'],
    ],
    annualWithholding: '02-02',
    annualVat: '01-30',
    thirdParties: '03-02',
    intraCommunity: [
      '01-30', '02-20', '03-20', '04-20', '05-20', '06-22',
      '07-20', '09-21', '09-21', '10-20', '11-20', '12-21',
    ],
    nationalHolidays: ['01-01', '01-06', '04-03', '05-01', '10-12', '12-08', '12-25'],
  },
  2027: {
    income: ['04-06', '06-30', '06-25'],
    companies: ['07-26', '07-21'],
    advances: [['04-20', '04-15'], ['10-20', '10-15'], ['12-20', '12-15']],
    withholding: [['01-20', '01-15'], ['04-20', '04-15'], ['07-20', '07-15'], ['10-20', '10-15']],
    instalmentsAndVat: [['02-01', '01-27'], ['04-20', '04-15'], ['07-20', '07-15'], ['10-20', '10-15']],
    // The AEAT lists October 14 for 09/2027 but October 15 for 3T/2027.
    monthlyWithholding: [
      ['01-20', '01-15'], ['02-22', '02-17'], ['03-22', '03-16'], ['04-20', '04-15'],
      ['05-20', '05-17'], ['06-21', '06-16'], ['07-20', '07-15'], ['08-20', '08-17'],
      ['09-20', '09-15'], ['10-20', '10-14'], ['11-22', '11-17'], ['12-20', '12-15'],
    ],
    monthlyVat: [
      ['02-01', '01-27'], ['03-01', '02-24'], ['03-30', '03-23'], ['04-30', '04-27'],
      ['05-31', '05-26'], ['06-30', '06-25'], ['07-30', '07-27'], ['08-30', '08-25'],
      ['09-30', '09-27'], ['11-02', '10-27'], ['11-30', '11-25'], ['12-30', '12-27'],
    ],
    annualWithholding: '02-01',
    annualVat: '02-01',
    thirdParties: '03-01',
    intraCommunity: [
      '02-01', '02-22', '03-22', '04-20', '05-20', '06-21',
      '07-20', '09-20', '09-20', '10-20', '11-22', '12-20',
    ],
    nationalHolidays: ['01-01', '01-06', '03-26', '10-12', '11-01', '12-06', '12-08'],
  },
}
