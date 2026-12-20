// Package accounting is independent of the invoice and backup packages.
package accounting

type EventRecord struct {
	ID        string `bson:"_id" json:"id"`
	ProfileID string `bson:"profileId" json:"profileId"`
	Sequence  int64  `bson:"sequence" json:"sequence"`
	Payload   []byte `bson:"payload" json:"payload"`
}

type Config struct {
	VATReview bool   `json:"vatReview,omitempty"`
	Start     string `json:"start"`
	Activity  string `json:"activity"`
	Regime    string `json:"regime"`
	Plan      string `json:"plan"`
	Bank      string `json:"bank"`
	YearStart int    `json:"yearStart"`
	Auto      bool   `json:"auto"`
}

type Party struct {
	ID      string `json:"id"`
	Name    string `json:"name"`
	TaxID   string `json:"taxId"`
	Account string `json:"account"`
}

type Tax struct {
	Base        int64   `json:"base"`
	VAT         int64   `json:"vat"`
	Rate        float64 `json:"rate"`
	Withholding int64   `json:"withholding"`
	Deductible  int64   `json:"deductible"`
}

type Source struct {
	ID       string `json:"id"`
	Kind     string `json:"kind"`
	Date     string `json:"date"`
	Number   string `json:"number"`
	Party    string `json:"party"`
	PartyID  string `json:"partyId"`
	TaxID    string `json:"taxId"`
	Memo     string `json:"memo"`
	Currency string `json:"currency"`
	Total    int64  `json:"total"`
	Paid     bool   `json:"paid"`
	Taxes    []Tax  `json:"taxes"`
	Issue    string `json:"issue"`
}

type Sources struct {
	Company bool     `json:"company"`
	Items   []Source `json:"items"`
	Clients []Party  `json:"clients"`
}

type Line struct {
	Account string `json:"account"`
	Label   string `json:"label"`
	Debit   int64  `json:"debit"`
	Credit  int64  `json:"credit"`
}

type Allocation struct {
	EntryID string `json:"entryId"`
	Amount  int64  `json:"amount"`
}

type Entry struct {
	Matched      bool         `json:"matched,omitempty"`
	AdvanceID    string       `json:"advanceId,omitempty"`
	AppliedBy    string       `json:"appliedBy,omitempty"`
	Special      *Special     `json:"special,omitempty"`
	AssetID      string       `json:"assetId,omitempty"`
	Fiscal       int64        `json:"fiscal"`
	EndDate      string       `json:"endDate,omitempty"`
	Released     bool         `json:"released"`
	HistoricPaid bool         `json:"historicPaid,omitempty"`
	ID           string       `json:"id"`
	Kind         string       `json:"kind"`
	Date         string       `json:"date"`
	Memo         string       `json:"memo"`
	Number       string       `json:"number"`
	Seq          int64        `json:"seq"`
	SourceID     string       `json:"sourceId"`
	BankID       string       `json:"bankId"`
	PartyID      string       `json:"partyId"`
	Party        string       `json:"party"`
	TaxID        string       `json:"taxId"`
	Account      string       `json:"account"`
	Lines        []Line       `json:"lines"`
	Taxes        []Tax        `json:"taxes"`
	Total        int64        `json:"total"`
	Remaining    int64        `json:"remaining"`
	Reverses     string       `json:"reverses"`
	Reversed     bool         `json:"reversed"`
	Allocations  []Allocation `json:"allocations"`
	Fee          int64        `json:"fee"`
	Period       string       `json:"period"`
}

type Snapshot struct {
	Years     []Annual          `json:"years"`
	NextYear  *Annual           `json:"nextYear"`
	Assets    []Asset           `json:"assets"`
	Revision  int64             `json:"revision"`
	Config    *Config           `json:"config"`
	Items     []Source          `json:"items"`
	Pending   []Source          `json:"pending"`
	Clients   []Party           `json:"clients"`
	Suppliers []Party           `json:"suppliers"`
	Entries   []Entry           `json:"entries"`
	Closed    []string          `json:"closed"`
	Accounts  map[string]string `json:"accounts"`
}

type Command struct {
	EntryID     string       `json:"entryId,omitempty"`
	AdvanceID   string       `json:"advanceId,omitempty"`
	Special     *Special     `json:"special,omitempty"`
	AssetID     string       `json:"assetId,omitempty"`
	Amount      *int64       `json:"amount,omitempty"`
	Fiscal      *int64       `json:"fiscal,omitempty"`
	Residual    int64        `json:"residual,omitempty"`
	Months      int          `json:"months,omitempty"`
	EndDate     string       `json:"endDate,omitempty"`
	RequestID   string       `json:"requestId,omitempty"`
	Revision    int64        `json:"revision,omitempty"`
	Kind        string       `json:"kind,omitempty"`
	Config      *Config      `json:"config,omitempty"`
	Supplier    *Party       `json:"supplier,omitempty"`
	Date        string       `json:"date,omitempty"`
	Memo        string       `json:"memo,omitempty"`
	Account     string       `json:"account,omitempty"`
	Number      string       `json:"number,omitempty"`
	PartyID     string       `json:"partyId,omitempty"`
	SourceID    string       `json:"sourceId,omitempty"`
	Reverses    string       `json:"reverses,omitempty"`
	BankID      string       `json:"bankId,omitempty"`
	Taxes       []Tax        `json:"taxes,omitempty"`
	Allocations []Allocation `json:"allocations,omitempty"`
	Lines       []Line       `json:"lines,omitempty"`
	Period      string       `json:"period,omitempty"`
	Fee         int64        `json:"fee,omitempty"`
}
