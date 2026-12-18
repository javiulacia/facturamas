import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

const helper = process.env.FACTURAMAS_TEST_ASSISTANT
const live = { skip: !helper || process.env.FACTURAMAS_TEST_MODEL !== '1' }

function scan(data) {
  return JSON.parse(execFileSync(helper, [], {
    input: JSON.stringify({ task: 'expense', prompt: data.toString('base64') }),
    timeout: 60_000, maxBuffer: 32_768, encoding: 'utf8',
  }))
}

// Minimal ASCII-only fixture. No customer data or committed PDF/image binaries.
function receipt(pages = 1, blank = false, tax = 'IVA: 31,55 EUR') {
  const lines = [
    'Proveedor: Taller Norte', 'NIF: B12345678', 'Factura: F-2026-001',
    'Fecha: 15/10/2026', 'Servicios de mantenimiento', 'Base imponible: 150,25 EUR',
    tax, 'Total: 181,80 EUR',
  ]
  const stream = '1 g 0 0 900 1100 re f 0 g\n' + (blank ? '' :
    'BT /F1 32 Tf 80 950 Td 70 TL\n' + lines.map(line => '(' + line + ") '").join('\n') + '\nET\n')
  const ids = Array.from({ length: pages }, (_, i) => i + 5)
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Count ' + pages + ' /Kids [' + ids.map(n => n + ' 0 R').join(' ') + '] >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    '<< /Length ' + stream.length + ' >>\nstream\n' + stream + 'endstream',
    ...ids.map(() => '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 900 1100] /Resources << /Font << /F1 3 0 R >> >> /Contents 4 0 R >>'),
  ]
  let pdf = '%PDF-1.4\n'
  const offsets = objects.map((object, i) => {
    const start = pdf.length
    pdf += (i + 1) + ' 0 obj\n' + object + '\nendobj\n'
    return String(start).padStart(10, '0') + ' 00000 n \n'
  })
  const xref = pdf.length
  pdf += 'xref\n0 ' + (objects.length + 1) + '\n0000000000 65535 f \n' + offsets.join('')
  pdf += 'trailer\n<< /Size ' + (objects.length + 1) + ' /Root 1 0 R >>\nstartxref\n' + xref + '\n%%EOF\n'
  return Buffer.from(pdf)
}

test('el lector de gastos rechaza documentos incompatibles y de más de 6 MiB', { skip: !helper }, () => {
  for (const data of [Buffer.from('privado'), Buffer.alloc(6 * 1024 * 1024 + 1)]) {
    const result = scan(data)
    assert.deepEqual(Object.keys(result), ['error'])
    assert.doesNotMatch(result.error, /privado/)
  }
})

test('el lector de gastos rechaza PDF de cuatro páginas y páginas en blanco', live, () => {
  assert.match(scan(receipt(4)).error, /tres páginas/)
  assert.match(scan(receipt(1, true)).error, /legible/)
})

test('PDFKit y Apple Intelligence extraen los campos de un justificante de prueba', live, () => {
  const result = scan(receipt())
  assert.equal(result.vendor, 'Taller Norte')
  assert.equal(result.taxId, 'B12345678')
  assert.equal(result.invoiceNumber, 'F-2026-001')
  assert.equal(result.expenseDate, '2026-10-15')
  assert.equal(result.currency, 'EUR')
  assert.equal(result.amount, 181.8)
  assert.equal(result.baseAmount, 150.25)
  assert.equal(result.vatAmount, 31.55)
  assert.ok(result.category)
})

test('el porcentaje de IVA no se usa como importe', live, () => {
  const result = scan(receipt(1, false, 'IVA: 21 %'))
  assert.equal(result.vatAmount, null)
})

test('Vision reconoce el total en PNG, JPEG y PDF escaneado sin capa de texto', live, () => {
  const temp = mkdtempSync(join(tmpdir(), 'fm-ocr-'))
  try {
    const pdf = join(temp, 'sample.pdf')
    writeFileSync(pdf, receipt())
    for (const format of ['png', 'jpeg']) {
      const file = join(temp, 'sample.' + format)
      execFileSync('/usr/bin/sips', ['-s', 'format', format, pdf, '--out', file])
      const result = scan(readFileSync(file))
      assert.equal(result.amount, 181.8, format + ' · ' + JSON.stringify(result))
    }
    const scanned = join(temp, 'scanned.pdf')
    execFileSync('/usr/bin/sips', ['-s', 'format', 'pdf', join(temp, 'sample.jpeg'), '--out', scanned])
    assert.equal(scan(readFileSync(scanned)).amount, 181.8)
  } finally {
    rmSync(temp, { recursive: true, force: true })
  }
})
