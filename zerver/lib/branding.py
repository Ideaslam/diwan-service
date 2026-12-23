import re

from django.conf import settings
from django.utils import translation
from django.utils.functional import lazy
from django_stubs_ext import StrPromise

# Source strings and translation catalogs keep the upstream name, so that
# catalogs stay valid and upstream changes merge cleanly. The configured
# product name is substituted only when a string is displayed. The Arabic
# catalog mixes the Latin name with this transliteration of it.
UPSTREAM_PRODUCT_NAME = "Zulip"
UPSTREAM_PRODUCT_NAME_PATTERN = re.compile(rf"\b{UPSTREAM_PRODUCT_NAME}\b|زوليب")
ARABIC_LETTER_PATTERN = re.compile(r"[\u0620-\u064a]")


def get_product_name() -> str:
    """The product name to show on its own in the active language."""
    if translation.get_language() == "ar":
        return settings.PRODUCT_NAME_ARABIC
    return settings.PRODUCT_NAME


def apply_product_name(text: str | StrPromise) -> str:
    """Call this on translated text before formatting any variables into
    it, so that names chosen by users are never rewritten."""
    text = str(text)
    if settings.PRODUCT_NAME == UPSTREAM_PRODUCT_NAME:
        return text
    # Decide by script rather than by language, since strings that have
    # not been translated yet are displayed in English.
    if ARABIC_LETTER_PATTERN.search(text):
        product_name = settings.PRODUCT_NAME_ARABIC
    else:
        product_name = settings.PRODUCT_NAME
    return UPSTREAM_PRODUCT_NAME_PATTERN.sub(lambda match: product_name, text)


apply_product_name_lazy = lazy(apply_product_name, str)


class ProductNameTranslations:
    """The gettext functions used by Jinja2 templates, with the product
    name applied before Jinja2 formats variables into the result."""

    @staticmethod
    def gettext(message: str) -> str:
        return apply_product_name(translation.gettext(message))

    @staticmethod
    def ngettext(singular: str, plural: str, number: int) -> str:
        return apply_product_name(translation.ngettext(singular, plural, number))

    @staticmethod
    def pgettext(context: str, message: str) -> str:
        return apply_product_name(translation.pgettext(context, message))

    @staticmethod
    def npgettext(context: str, singular: str, plural: str, number: int) -> str:
        return apply_product_name(translation.npgettext(context, singular, plural, number))
