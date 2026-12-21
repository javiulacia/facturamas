package services

import (
	"bytes"
	"context"
	"fmt"
	"image"
	"image/color"
	"image/draw"
	"image/jpeg"
	"image/png"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"facturamas-api/internal/domain"
	"github.com/go-pdf/fpdf"
)

const (
	invoicePDFCreator   = "Facturamas PDF v3"
	descriptionFontSize = 9

	pdfAccentR = 53
	pdfAccentG = 63
	pdfAccentB = 92
	pdfMutedR  = 120
	pdfMutedG  = 124
	pdfMutedB  = 133
	pdfLineR   = 227
	pdfLineG   = 229
	pdfLineB   = 232
)

type PDFService struct {
	outputDir string
	logoDir   string
	cacheMu   sync.Mutex
}

func NewPDFService(outputDir string, logoDir string) *PDFService {
	os.MkdirAll(outputDir, 0700)
	os.MkdirAll(logoDir, 0700)
	return &PDFService{
		outputDir: outputDir,
		logoDir:   logoDir,
	}
}

func (s *PDFService) GenerateInvoicePDF(invoice *domain.Invoice) (string, error) {
	return s.generateInvoicePDF(invoice, nil)
}

func (s *PDFService) generateInvoicePDF(invoice *domain.Invoice, previous os.FileInfo) (string, error) {
	pdf := fpdf.New("P", "mm", "A4", "")
	pdf.SetCreator(invoicePDFCreator, false)
	pdf.SetMargins(14, 14, 14)
	pdf.SetAutoPageBreak(true, 16)
	pdf.AliasNbPages("{nb}")
	pdf.SetFooterFunc(func() {
		pdf.SetY(-10)
		pdf.SetTextColor(pdfMutedR, pdfMutedG, pdfMutedB)
		pdf.SetFont("Arial", "", 8)
		pdf.CellFormat(0, 4, fmt.Sprintf("%d/{nb}", pdf.PageNo()), "", 0, "R", false, 0, "")
	})
	pdf.AddPage()

	tr := pdf.UnicodeTranslatorFromDescriptor("")

	writeText := func(w, h float64, text string, border string, ln int, align string, fill bool) {
		pdf.CellFormat(w, h, tr(text), border, ln, align, fill, 0, "")
	}

	writeMultiline := func(w, h float64, text string, align string) {
		pdf.MultiCell(w, h, tr(text), "", align, false)
	}

	drawSectionTitle := func(title string) {
		pdf.SetTextColor(pdfMutedR, pdfMutedG, pdfMutedB)
		pdf.SetFont("Arial", "B", 8)
		writeText(0, 5, strings.ToUpper(title), "", 1, "", false)
		pdf.SetDrawColor(pdfLineR, pdfLineG, pdfLineB)
		y := pdf.GetY()
		pdf.Line(pdf.GetX(), y, 196, y)
		pdf.Ln(2)
	}

	writeBlockLines := func(x, y, w float64, title string, lines []string) float64 {
		pdf.SetXY(x, y)
		drawSectionTitle(title)
		pdf.SetTextColor(55, 55, 55)
		pdf.SetFont("Arial", "B", 9)
		pdf.SetX(x)
		writeText(w, 5, fallback(firstLine(lines), "-"), "", 1, "L", false)
		pdf.SetFont("Arial", "", 8.8)
		for _, line := range lines[1:] {
			pdf.SetX(x)
			writeMultiline(w, 4.5, line, "L")
		}
		return pdf.GetY()
	}

	detailsText := strings.TrimSpace(invoice.Notes)

	referenceLines := []string{
		fmt.Sprintf("Referencia de factura: %s", invoice.Number),
	}
	if invoice.Client.TaxID != "" {
		referenceLines = append(referenceLines, fmt.Sprintf("Referencia del cliente: %s", invoice.Client.TaxID))
	}
	referenceLines = append(referenceLines, fmt.Sprintf("Emitida el %s", invoice.IssueDate.Format("2 Jan 2006")))

	// Header
	logoBottomY := s.renderLogo(pdf, invoice.ProfileID, strings.TrimSpace(invoice.Emitter.LogoURL))

	pdf.SetTextColor(0, 0, 0)
	pdf.SetFont("Arial", "B", 22)
	writeText(110, 10, "Factura", "", 1, "L", false)

	pdf.SetFont("Arial", "", 9)
	pdf.SetTextColor(55, 55, 55)
	for _, line := range referenceLines {
		writeText(110, 6, line, "", 1, "L", false)
	}

	pdf.Ln(3)
	pdf.SetFont("Arial", "B", 10)
	pdf.SetTextColor(55, 55, 55)
	writeText(110, 7, fmt.Sprintf("Vencimiento: %s", formatDueDate(invoice.DueDate)), "", 1, "L", false)

	pdf.SetY(max(pdf.GetY(), max(54, logoBottomY+6)))

	// Parties
	leftX := 14.0
	rightX := 118.0
	blockY := pdf.GetY()
	blockWidth := 78.0

	leftLines := emitterLines(invoice.Emitter)
	rightLines := append([]string{fallback(invoice.Client.Name, "-")}, clientLines(invoice.Client)...)
	leftEndY := writeBlockLines(leftX, blockY, blockWidth, "Emisor", leftLines)
	rightEndY := writeBlockLines(rightX, blockY, blockWidth, "Facturar a", rightLines)

	pdf.SetY(max(leftEndY, rightEndY))
	pdf.Ln(8)

	// Project notes
	if detailsText != "" {
		drawSectionTitle("Notas del proyecto")
		pdf.SetTextColor(55, 55, 55)
		pdf.SetFont("Arial", "", 8.5)
		writeMultiline(0, 4.5, detailsText, "L")
		pdf.Ln(4)
	}

	// Reserve space for the totals and payment instructions after the last row.
	pageWidth, pageHeight := pdf.GetPageSize()
	left, _, right, bottom := pdf.GetMargins()
	pageEnd := pageHeight - bottom
	payment := paymentSummary(invoice)
	pdf.SetFont("Arial", "", 7.5)
	if err := pdf.Error(); err != nil {
		return "", err
	}
	paymentHeight := 3.8 * float64(len(pdf.SplitLines([]byte(tr(payment)), pageWidth-left-right)))
	summaryHeight := 8 + 2*7 + 4 + 8 + 18 + paymentHeight
	if !isCompanyInvoice(invoice) {
		summaryHeight += 7
	}
	drawInvoiceTable(pdf, invoice, tr, pageEnd, summaryHeight)

	if pdf.GetY()+summaryHeight > pageEnd {
		pdf.AddPage()
	}
	pdf.Ln(2)
	y := pdf.GetY()
	pdf.Line(left, y, pageWidth-right, y)
	pdf.Ln(6)

	// Match the table's right edge and leave room for large subtotals.
	labelW := 48.0
	valueW := 28.0
	pdf.SetFont("Arial", "B", 11)
	for _, amount := range []float64{invoice.Subtotal, invoice.VATAmount, -invoice.WithholdingAmount} {
		valueW = max(valueW, pdf.GetStringWidth(tr(formatPlainMoney(amount, invoice.Currency)))+2*pdf.GetCellMargin())
	}
	pdf.SetFont("Arial", "B", 16)
	grandTotal := formatPlainMoney(invoice.GrandTotal, invoice.Currency)
	// The shorter "TOTAL" label only needs 20 mm on the last line.
	valueW = max(valueW, pdf.GetStringWidth(tr(grandTotal))+20-labelW)
	totalsX := pageWidth - right - labelW - valueW
	pdf.SetX(totalsX)
	pdf.SetTextColor(90, 90, 90)
	pdf.SetFont("Arial", "", 9)
	writeText(labelW, 7, "TOTAL (SIN IMPUESTOS)", "", 0, "L", false)
	pdf.SetFont("Arial", "B", 11)
	writeText(valueW, 7, formatPlainMoney(invoice.Subtotal, invoice.Currency), "", 1, "R", false)

	pdf.SetX(totalsX)
	pdf.SetFont("Arial", "", 9)
	writeText(labelW, 7, fmt.Sprintf("IVA (%.0f%%)", vatPercent(invoice)), "", 0, "L", false)
	pdf.SetFont("Arial", "B", 11)
	writeText(valueW, 7, formatPlainMoney(invoice.VATAmount, invoice.Currency), "", 1, "R", false)

	if !isCompanyInvoice(invoice) {
		pdf.SetX(totalsX)
		pdf.SetFont("Arial", "", 9)
		writeText(labelW, 7, fmt.Sprintf("IRPF (%.0f%%)", withholdingPercent(invoice)), "", 0, "L", false)
		pdf.SetFont("Arial", "B", 11)
		writeText(valueW, 7, formatSignedMoney(-invoice.WithholdingAmount, invoice.Currency), "", 1, "R", false)
	}

	pdf.SetDrawColor(pdfLineR, pdfLineG, pdfLineB)
	y = pdf.GetY()
	pdf.Line(totalsX, y, pageWidth-right, y)
	pdf.Ln(4)

	pdf.SetX(totalsX)
	pdf.SetTextColor(80, 80, 80)
	pdf.SetFont("Arial", "B", 10)
	writeText(labelW, 8, "TOTAL", "", 0, "L", false)
	pdf.SetTextColor(0, 0, 0)
	pdf.SetFont("Arial", "B", 16)
	writeText(valueW, 8, grandTotal, "", 1, "R", false)

	// Footer / payment info
	pdf.SetY(max(pdf.GetY()+18, min(238, pageEnd-paymentHeight)))
	pdf.SetTextColor(95, 95, 95)
	pdf.SetFont("Arial", "", 7.5)
	writeMultiline(0, 3.8, payment, "L")

	filename := fmt.Sprintf("invoice_%s.pdf", invoice.ID.Hex())
	// Readers may be previewing or downloading the same invoice during a refresh.
	tmp, err := os.CreateTemp(s.outputDir, "invoice-*.tmp")
	if err != nil {
		return "", err
	}
	defer os.Remove(tmp.Name())
	if err := pdf.Output(tmp); err != nil {
		tmp.Close()
		return "", err
	}
	if err := tmp.Close(); err != nil {
		return "", err
	}
	path := s.GetPDFPath(filename)
	s.cacheMu.Lock()
	defer s.cacheMu.Unlock()
	if previous != nil {
		// A concurrent edit takes precedence over refreshing an old layout.
		current, err := os.Stat(path)
		if err != nil {
			return "", err
		}
		if !os.SameFile(previous, current) {
			return filename, nil
		}
	}
	if err := os.Rename(tmp.Name(), path); err != nil {
		return "", err
	}

	return filename, nil
}

func drawInvoiceTable(pdf *fpdf.Fpdf, invoice *domain.Invoice, tr func(string) string, pageEnd, summaryHeight float64) {
	const (
		numericGap   = 5.0
		headerHeight = 8.0
		lineHeight   = 4.5
		padding      = 1.75 // Keep one-line rows at their original 8 mm.
	)
	// Use all the space between the page margins. Keep numeric columns compact
	// unless a large value needs more room, with the same widths on every page.
	pageWidth, _ := pdf.GetPageSize()
	left, top, right, _ := pdf.GetMargins()
	qtyWidth, unitWidth, totalWidth := 18.0, 32.0, 32.0
	pdf.SetFont("Arial", "", descriptionFontSize)
	for _, item := range invoice.Lines {
		qtyWidth = max(qtyWidth, pdf.GetStringWidth(formatQuantity(item.Quantity))+numericGap)
		unitWidth = max(unitWidth, pdf.GetStringWidth(tr(formatPlainMoney(item.UnitPrice, invoice.Currency)))+numericGap)
		totalWidth = max(totalWidth, pdf.GetStringWidth(tr(formatPlainMoney(item.Subtotal, invoice.Currency)))+numericGap)
	}
	descriptionWidth := pageWidth - left - right - qtyWidth - unitWidth - totalWidth
	header := func() {
		pdf.SetTextColor(70, 70, 70)
		pdf.SetFont("Arial", "B", 8)
		pdf.CellFormat(descriptionWidth, 6, tr("Descripción"), "", 0, "L", false, 0, "")
		pdf.CellFormat(qtyWidth, 6, tr(billingUnitLabel(invoice.BillingUnit)), "", 0, "R", false, 0, "")
		pdf.CellFormat(unitWidth, 6, "Precio unitario", "", 0, "R", false, 0, "")
		pdf.CellFormat(totalWidth, 6, "Total base", "", 1, "R", false, 0, "")
		pdf.SetDrawColor(pdfLineR, pdfLineG, pdfLineB)
		pdf.Line(left, pdf.GetY(), pageWidth-right, pdf.GetY())
		pdf.Ln(2)
		pdf.SetFont("Arial", "", descriptionFontSize)
		pdf.SetTextColor(55, 55, 55)
	}

	fullPage := pageEnd - top - headerHeight
	for i, item := range invoice.Lines {
		// Split and print the same encoded bytes so accented letters are measured once.
		lines := pdf.SplitLines([]byte(tr(item.Description)), descriptionWidth)
		if len(lines) == 0 {
			lines = [][]byte{nil}
		}
		height := 2*padding + float64(len(lines))*lineHeight
		if height > fullPage {
			height = 2*padding + lineHeight
		} else if i == len(invoice.Lines)-1 && height+summaryHeight <= fullPage {
			height += summaryHeight
		}
		needsHeader := i == 0
		if needsHeader {
			height += headerHeight
		}
		if pdf.GetY()+height > pageEnd {
			pdf.AddPage()
			needsHeader = true
		}
		if needsHeader {
			header()
		}

		pdf.Ln(padding)
		for j, text := range lines {
			// A single description can be longer than a whole page.
			if pdf.GetY()+lineHeight+padding > pageEnd {
				pdf.AddPage()
				header()
				pdf.Ln(padding)
			}
			pdf.CellFormat(descriptionWidth, lineHeight, string(text), "", 0, "L", false, 0, "")
			if j == 0 {
				pdf.CellFormat(qtyWidth, lineHeight, formatQuantity(item.Quantity), "", 0, "R", false, 0, "")
				pdf.CellFormat(unitWidth, lineHeight, tr(formatPlainMoney(item.UnitPrice, invoice.Currency)), "", 0, "R", false, 0, "")
				pdf.CellFormat(totalWidth, lineHeight, tr(formatPlainMoney(item.Subtotal, invoice.Currency)), "", 0, "R", false, 0, "")
			}
			pdf.Ln(lineHeight)
		}
		pdf.Ln(padding)
	}
}

func hasCurrentInvoiceLayout(data []byte) bool {
	return bytes.Contains(data, []byte("/Creator ("+invoicePDFCreator+")"))
}

func (s *PDFService) GetPDFPath(filename string) string {
	return filepath.Join(s.outputDir, filename)
}

func (s *PDFService) RemovePDF(filename string) error {
	if filename == "" {
		return nil
	}

	s.cacheMu.Lock()
	defer s.cacheMu.Unlock()
	err := os.Remove(s.GetPDFPath(filename))
	if err != nil && !os.IsNotExist(err) {
		return err
	}

	return nil
}

func partyLines(name, address, taxID, email, phone string, isEmitter bool) []string {
	lines := []string{fallback(name, "-")}
	if taxID != "" {
		lines = append(lines, fmt.Sprintf("NIF/CIF: %s", taxID))
	}
	lines = append(lines, splitNonEmpty(address)...)
	if email != "" {
		lines = append(lines, fmt.Sprintf("Email: %s", email))
	}
	if isEmitter && phone != "" {
		lines = append(lines, fmt.Sprintf("Telefono: %s", phone))
	}
	return lines
}

func emitterLines(emitter domain.EmitterData) []string {
	lines := []string{fallback(emitter.Name, "-")}
	if emitter.TaxID != "" {
		lines = append(lines, fmt.Sprintf("NIF/CIF: %s", emitter.TaxID))
	}
	lines = append(lines, splitNonEmpty(formatEmitterAddress(emitter))...)
	if emitter.Email != "" {
		lines = append(lines, fmt.Sprintf("Email: %s", emitter.Email))
	}
	if emitter.Phone != "" {
		lines = append(lines, fmt.Sprintf("Telefono: %s", emitter.Phone))
	}
	return lines
}

func clientLines(client domain.ClientData) []string {
	if client.TaxID != "" {
		lines := []string{fmt.Sprintf("NIF/CIF: %s", client.TaxID)}
		lines = append(lines, splitNonEmpty(formatClientAddress(client))...)
		if client.Email != "" {
			lines = append(lines, fmt.Sprintf("Contacto: %s", client.Email))
		}
		return lines
	}
	lines := splitNonEmpty(formatClientAddress(client))
	if client.Email != "" {
		lines = append(lines, fmt.Sprintf("Contacto: %s", client.Email))
	}
	return lines
}

func formatClientAddress(client domain.ClientData) string {
	parts := []string{}
	if strings.TrimSpace(client.Address) != "" {
		parts = append(parts, strings.TrimSpace(client.Address))
	}

	location := strings.TrimSpace(strings.Join([]string{
		strings.TrimSpace(client.PostalCode),
		strings.TrimSpace(client.City),
	}, " "))
	if location != "" {
		parts = append(parts, location)
	}

	if strings.TrimSpace(client.Country) != "" {
		parts = append(parts, strings.TrimSpace(client.Country))
	}

	return strings.Join(parts, "\n")
}

func formatEmitterAddress(emitter domain.EmitterData) string {
	parts := []string{}
	if strings.TrimSpace(emitter.Address) != "" {
		parts = append(parts, strings.TrimSpace(emitter.Address))
	}

	location := strings.TrimSpace(strings.Join([]string{
		strings.TrimSpace(emitter.PostalCode),
		strings.TrimSpace(emitter.City),
	}, " "))
	if location != "" {
		parts = append(parts, location)
	}

	if strings.TrimSpace(emitter.Country) != "" {
		parts = append(parts, strings.TrimSpace(emitter.Country))
	}

	return strings.Join(parts, "\n")
}

func splitNonEmpty(value string) []string {
	raw := strings.Split(value, "\n")
	lines := make([]string, 0, len(raw))
	for _, line := range raw {
		trimmed := strings.TrimSpace(line)
		if trimmed != "" {
			lines = append(lines, trimmed)
		}
	}
	return lines
}

func firstLine(lines []string) string {
	if len(lines) == 0 {
		return ""
	}
	return lines[0]
}

func formatDueDate(dueDate time.Time) string {
	if dueDate.IsZero() {
		return "-"
	}
	return dueDate.Format("2 Jan 2006")
}

func billingUnitLabel(unit domain.BillingUnit) string {
	if unit == domain.BillingUnitDays {
		return "Dias"
	}
	if unit == domain.BillingUnitService {
		return "Servicio"
	}
	return "Horas"
}

func formatQuantity(value float64) string {
	if value == float64(int64(value)) {
		return fmt.Sprintf("%.0f", value)
	}
	return fmt.Sprintf("%.2f", value)
}

func formatPlainMoney(amount float64, currency string) string {
	symbol := currency
	if currency == "EUR" {
		symbol = "EUR"
	}
	return fmt.Sprintf("%s%.2f %s", amountPrefix(amount), abs(amount), symbol)
}

func formatSignedMoney(amount float64, currency string) string {
	return formatPlainMoney(amount, currency)
}

func amountPrefix(amount float64) string {
	if amount < 0 {
		return "-"
	}
	return ""
}

func abs(value float64) float64 {
	if value < 0 {
		return -value
	}
	return value
}

func withholdingPercent(invoice *domain.Invoice) float64 {
	if len(invoice.Lines) == 0 {
		return 0
	}
	return invoice.Lines[0].Withholding
}

func vatPercent(invoice *domain.Invoice) float64 {
	if len(invoice.Lines) == 0 {
		return 0
	}
	return invoice.Lines[0].VAT
}

func paymentSummary(invoice *domain.Invoice) string {
	lines := []string{
		"Para pagar por transferencia bancaria, utiliza los datos indicados a continuacion",
		fmt.Sprintf("e incluye como referencia la factura: %s", invoice.Number),
		"",
		fmt.Sprintf("Beneficiario: %s", fallback(invoice.Emitter.Name, "-")),
	}
	if invoice.Emitter.IBAN != "" {
		lines = append(lines, fmt.Sprintf("IBAN: %s", invoice.Emitter.IBAN))
	}
	if invoice.Emitter.TaxID != "" {
		lines = append(lines, fmt.Sprintf("Referencia fiscal / NIF: %s", invoice.Emitter.TaxID))
	}
	return strings.Join(lines, "\n")
}

func isCompanyInvoice(invoice *domain.Invoice) bool {
	return strings.TrimSpace(invoice.Emitter.ProfileType) == string(domain.ProfileTypeCompany)
}

func (s *PDFService) renderLogo(pdf *fpdf.Fpdf, profileID, logoURL string) float64 {
	if logoURL == "" {
		return 0
	}

	imageData, imageType, err := s.fetchLogoImage(profileID, logoURL)
	if err != nil {
		return 0
	}
	imageData, err = logoForPDF(imageData, imageType)
	if err != nil {
		return 0
	}

	imageName := fmt.Sprintf("remote-logo-%d", time.Now().UnixNano())
	info := pdf.RegisterImageOptionsReader(imageName, fpdf.ImageOptions{
		ImageType: imageType,
		ReadDpi:   true,
	}, bytes.NewReader(imageData))
	if info == nil {
		return 0
	}

	width, height := info.Extent()
	if width == 0 || height == 0 {
		return 0
	}

	maxWidth := 42.0
	maxHeight := 20.0
	scale := min(maxWidth/width, maxHeight/height)
	if scale > 1 {
		scale = 1
	}

	drawWidth := width * scale
	drawHeight := height * scale
	x := 196.0 - drawWidth
	y := 14.0
	pdf.ImageOptions(imageName, x, y, drawWidth, drawHeight, false, fpdf.ImageOptions{
		ImageType: imageType,
		ReadDpi:   true,
	}, 0, "")

	return y + drawHeight
}

// Only convert variants unsupported by fpdf. The original, including any
// transparency, stays in the profile's file and backups. fetchLogoImage
// already checked the image header and bounded the size and pixel count.
func logoForPDF(data []byte, ext string) ([]byte, error) {
	var out bytes.Buffer
	switch ext {
	case "png":
		// In the PNG IHDR chunk, bit depth is byte 24 and interlace byte 28.
		if data[24] <= 8 && data[28] == 0 {
			return data, nil
		}
		src, err := png.Decode(bytes.NewReader(data))
		if err != nil {
			return nil, err
		}
		dst := image.NewNRGBA(src.Bounds())
		draw.Draw(dst, dst.Bounds(), src, src.Bounds().Min, draw.Src)
		err = png.Encode(&out, dst)
		return out.Bytes(), err
	case "jpg":
		cfg, err := jpeg.DecodeConfig(bytes.NewReader(data))
		if err != nil || cfg.ColorModel != color.RGBAModel {
			return data, err
		}
		src, err := jpeg.Decode(bytes.NewReader(data))
		if err != nil {
			return nil, err
		}
		err = jpeg.Encode(&out, src, &jpeg.Options{Quality: 95})
		return out.Bytes(), err
	default:
		return data, nil
	}
}

func (s *PDFService) fetchLogoImage(profileID, logoURL string) ([]byte, string, error) {
	assets := NewLogoAssetService(s.logoDir)
	if !assets.IsLocalAssetURL(logoURL) {
		return downloadLogo(context.Background(), logoURL)
	}
	path := assets.ResolveLocalPath(logoURL)
	if path == "" || !strings.HasPrefix(filepath.Base(path), profileID+"-") {
		return nil, "", errLogoURL
	}
	data, err := readBackupLogo(path)
	if err != nil {
		return nil, "", err
	}
	ext, err := logoImageType(data)
	return data, ext, err
}

func formatSpanishMonth(date time.Time) string {
	months := []string{
		"enero",
		"febrero",
		"marzo",
		"abril",
		"mayo",
		"junio",
		"julio",
		"agosto",
		"septiembre",
		"octubre",
		"noviembre",
		"diciembre",
	}

	month := months[int(date.Month())-1]
	return fmt.Sprintf("%s %d", strings.Title(month), date.Year())
}

func fallback(value, alt string) string {
	if strings.TrimSpace(value) == "" {
		return alt
	}
	return value
}
