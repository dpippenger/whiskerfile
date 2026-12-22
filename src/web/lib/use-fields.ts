import { useId, useState } from "react";
import type { Errors } from "./api";

/**
 * A form's typed values and errors. `field` gives an input its id (`id`, a
 * dash and the field's name), value, error state and change handler;
 * `errorKey` is for a field whose error has another name.
 */
export function useFields<F extends object>(initial: F) {
  const id = useId();
  const [form, setForm] = useState(initial);
  const [errors, setErrors] = useState<Errors>({});
  const field = <K extends keyof F & string>(name: K, errorKey: string = name) => ({
    id: `${id}-${name}`,
    value: form[name],
    invalid: !!errors[errorKey],
    onChange: (e: { target: { value: string } }) => setForm((f) => ({ ...f, [name]: e.target.value })),
  });
  return { id, form, setForm, errors, setErrors, field };
}
