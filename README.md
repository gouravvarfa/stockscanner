Compressed NSE end-of-day day files (seed for .github/workflows/eod.yml). Restore: cat $(cat parts.txt) | xz -d | tar -x
