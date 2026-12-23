// For documentation on i18n in Zulip, see:
// https://zulip.readthedocs.io/en/latest/translating/internationalization.html

import type {MessageDescriptor} from "@formatjs/intl";
import {DEFAULT_INTL_CONFIG, IntlErrorCode, createIntl, createIntlCache} from "@formatjs/intl";
import type {
    FormatXMLElementFn,
    Options as IntlMessageFormatOptions,
    PrimitiveType,
} from "intl-messageformat";
import _ from "lodash";

import {page_params} from "./base_page_params.ts";

// Sync this with zerver.lib.branding.
const UPSTREAM_PRODUCT_NAME = "Zulip";
const upstream_product_name_regex = /\bZulip\b|زوليب/g;
const arabic_letter_regex = /[\u{620}-\u{64A}]/u;

const {product_name: latin_product_name, product_name_arabic: arabic_product_name} = page_params;

// The product name to show on its own in the user's language.
export const product_name =
    page_params.request_language === "ar" ? arabic_product_name : latin_product_name;

// Source strings and translation catalogs keep the upstream name, so we
// substitute the product name in messages before any variables are
// formatted into them. This never rewrites names chosen by users.
function apply_product_name(message: string): string {
    // Decide by script rather than by language, since strings that have
    // not been translated yet are displayed in English.
    const name = arabic_letter_regex.test(message) ? arabic_product_name : latin_product_name;
    return message.replaceAll(upstream_product_name_regex, () => name);
}

function get_translation_data(): Record<string, string> {
    if (!("translation_data" in page_params)) {
        return {};
    }
    if (latin_product_name === UPSTREAM_PRODUCT_NAME) {
        return page_params.translation_data;
    }
    return Object.fromEntries(
        Object.entries(page_params.translation_data).map(([id, message]) => [
            id,
            apply_product_name(message),
        ]),
    );
}

const cache = createIntlCache();
export const intl = createIntl(
    {
        locale: page_params.request_language,
        defaultLocale: "en",
        messages: get_translation_data(),
        /* istanbul ignore next */
        onError(error) {
            // Ignore complaints about untranslated strings that were
            // added since the last sync-translations run.
            if (error.code !== IntlErrorCode.MISSING_TRANSLATION) {
                DEFAULT_INTL_CONFIG.onError(error);
            }
        },
    },
    cache,
);

export function format_message(
    descriptor: MessageDescriptor,
    values?: Record<string, PrimitiveType | FormatXMLElementFn<string, string>>,
    opts?: IntlMessageFormatOptions,
): string {
    if (
        latin_product_name !== UPSTREAM_PRODUCT_NAME &&
        typeof descriptor.defaultMessage === "string"
    ) {
        descriptor = {
            ...descriptor,
            defaultMessage: apply_product_name(descriptor.defaultMessage),
        };
    }
    return intl.formatMessage(descriptor, values, opts);
}

export function $t(
    descriptor: MessageDescriptor,
    values?: Record<string, PrimitiveType | FormatXMLElementFn<string, string>>,
    opts?: IntlMessageFormatOptions,
): string {
    return format_message(descriptor, values, opts);
}

export const default_html_elements = Object.fromEntries(
    ["b", "code", "em", "i", "kbd", "p", "strong"].map((tag) => [
        tag,
        (content_html: string[]) => `<${tag}>${content_html.join("")}</${tag}>`,
    ]),
);

export function $t_html(
    descriptor: MessageDescriptor,
    values?: Record<string, PrimitiveType | FormatXMLElementFn<string, string>>,
): string {
    return format_message(descriptor, {
        ...default_html_elements,
        ...Object.fromEntries(
            Object.entries(values ?? {}).map(([key, value]) => [
                key,
                typeof value === "function" ? value : _.escape(value?.toString()),
            ]),
        ),
    });
}

export let language_list: ((typeof page_params & {page_type: "home"})["language_list"][number] & {
    display_name: string;
})[];

export function get_language_name(language_code: string): string | undefined {
    return language_list.find((language) => language.code === language_code)?.name;
}

function get_language_display_name(language_code: string): string {
    switch (language_code) {
        // Chromium's Intl.DisplayNames returns English names for a few
        // languages, so we hard-code these ones.
        case "bqi":
            return "Bakhtiari";
        case "cy":
            return "Cymraeg";
        case "mn":
            return "Монгол";
        case "si":
            return "සිංහල";

        // Clarify our convention for these bare codes.
        case "en":
            language_code = "en-US";
            break;
        case "pt":
            language_code = "pt-BR";
            break;
    }

    return new Intl.DisplayNames([language_code], {type: "language", languageDisplay: "standard"})
        .of(language_code)!
        .replace(/^./u, (c) => c.toLocaleUpperCase(language_code));
}

export function initialize(language_params: {language_list: typeof language_list}): void {
    const language_list_raw = language_params.language_list;

    // Limit offered languages to options with percentage translation >= 5%
    language_list = [];
    for (const language of language_list_raw) {
        if (language.percent_translated === undefined || language.percent_translated >= 5) {
            language_list.push({
                code: language.code,
                locale: language.locale,
                name: language.name,
                percent_translated: language.percent_translated,
                display_name: get_language_display_name(language.code),
            });
        }
    }
}

type Language = {
    code: string;
    name_with_percent: string;
    selected: boolean;
};

export function get_language_list_columns(default_language: string): Language[] {
    const formatted_list: Language[] = [];
    for (const language of language_list) {
        let name_with_percent = language.display_name;
        if (language.percent_translated !== undefined) {
            name_with_percent = `${language.display_name} (${language.percent_translated}%)`;
        }

        const selected = default_language === language.code || default_language === language.locale;
        formatted_list.push({
            code: language.code,
            name_with_percent,
            selected,
        });
    }
    return formatted_list;
}
