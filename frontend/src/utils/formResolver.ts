import { z } from 'zod'
import { zodResolver } from '@hookform/resolvers/zod'
import type { FieldValues } from 'react-hook-form'

// Forms also hold read-only data such as invoice numbers. The schema selects
// the editable fields and converts dates and defaults before submission.
export function formResolver<T extends FieldValues>(schema: z.ZodType<T>) {
  return zodResolver(z.preprocess((values: T) => values, schema))
}
