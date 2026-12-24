CREATE TABLE invoice_templates (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL UNIQUE COLLATE NOCASE,
    body TEXT NOT NULL CHECK (json_valid(body)),
    terms_days INTEGER CHECK (terms_days BETWEEN 0 AND 365)
);
