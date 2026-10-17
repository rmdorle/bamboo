import { Text as RNText, TextInput as RNTextInput } from "react-native";
import type { TextInputProps, TextProps } from "react-native";
import { FONT_REGULAR } from "../theme/typography";

// React 19 ignores defaultProps on function components, so the app-wide base font
// is applied here instead. Explicit fontFamily in `style` still wins.
const baseFont = { fontFamily: FONT_REGULAR };

export function Text({ style, ...props }: TextProps & { ref?: React.Ref<RNText> }) {
  return <RNText {...props} style={[baseFont, style]} />;
}

export function TextInput({ style, ...props }: TextInputProps & { ref?: React.Ref<RNTextInput> }) {
  return <RNTextInput {...props} style={[baseFont, style]} />;
}

// Allow `TextInput` / `Text` to keep working as instance types, e.g. useRef<TextInput>(null).
export type Text = RNText;
export type TextInput = RNTextInput;
