export function EmailCodeInput({ value, onChange }) {
  return <label className="email-code-field">
    Код із листа
    <input name="code" type="text" inputMode="numeric" autoComplete="one-time-code"
      size={6} pattern="[0-9]{6}" required value={value}
      onChange={event => onChange(event.target.value.replace(/[^0-9]/g, '').slice(0, 6))}
      placeholder="6 цифр"/>
  </label>;
}

export function NewPasswordFields() {
  return <>
    <div className="field"><label htmlFor="new-password">Новий пароль</label>
      <input id="new-password" name="password" type="password" minLength={8} maxLength={72}
        autoComplete="new-password" aria-describedby="new-password-hint" required/>
      <span id="new-password-hint" className="field-hint">Щонайменше 8 символів, одна літера та одна цифра.</span>
    </div>
    <div className="field"><label htmlFor="confirm-new-password">Повторіть новий пароль</label>
      <input id="confirm-new-password" name="passwordConfirm" type="password" minLength={8} maxLength={72}
        autoComplete="new-password" required/>
    </div>
  </>;
}
