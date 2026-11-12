import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { PasswordInput } from "@/components/ui/password-input"

type FormFieldProps = React.ComponentProps<typeof Input> & {
  name: string
  label: string
  errors?: string[]
  hint?: string
}

/** Label + input + validation message, wired up for screen readers. */
export function FormField({ name, label, errors, hint, id = name, type, ...inputProps }: FormFieldProps) {
  const errorId = `${id}-error`
  const hintId = `${id}-hint`
  const invalid = Boolean(errors?.length)
  const fieldProps = {
    id,
    name,
    "aria-invalid": invalid || undefined,
    "aria-describedby": [invalid && errorId, hint && hintId].filter(Boolean).join(" ") || undefined,
    ...inputProps,
  }

  return (
    <div className="grid content-start gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      {type === "password" ? <PasswordInput {...fieldProps} /> : <Input type={type} {...fieldProps} />}
      {hint && !invalid && (
        <p id={hintId} className="text-xs text-muted-foreground">
          {hint}
        </p>
      )}
      {invalid && (
        <p id={errorId} className="text-xs text-destructive">
          {errors![0]}
        </p>
      )}
    </div>
  )
}
