from django.test import override_settings
from django.utils.translation import override as override_language

from zerver.lib.branding import ProductNameTranslations, apply_product_name, get_product_name
from zerver.lib.test_classes import ZulipTestCase
from zerver.models import Realm


@override_settings(PRODUCT_NAME="Diwan", PRODUCT_NAME_ARABIC="ديوان")
class BrandingTest(ZulipTestCase):
    def test_get_product_name(self) -> None:
        self.assertEqual(get_product_name(), "Diwan")
        with override_language("de"):
            self.assertEqual(get_product_name(), "Diwan")
        with override_language("ar"):
            self.assertEqual(get_product_name(), "ديوان")

    def test_apply_product_name(self) -> None:
        self.assertEqual(apply_product_name("Log in to Zulip!"), "Log in to Diwan!")
        self.assertEqual(
            apply_product_name("Zulip's #zulip at zulip.com, ZulipBot"),
            "Diwan's #zulip at zulip.com, ZulipBot",
        )
        with override_language("ar"):
            self.assertEqual(apply_product_name("مرحبًا بك في Zulip"), "مرحبًا بك في ديوان")
            self.assertEqual(apply_product_name("زوليب"), "ديوان")
            # Text without an Arabic translation keeps the Latin name.
            self.assertEqual(apply_product_name("About Zulip"), "About Diwan")

    @override_settings(PRODUCT_NAME="Zulip")
    def test_upstream_product_name(self) -> None:
        with override_language("ar"):
            self.assertEqual(apply_product_name("Zulip زوليب"), "Zulip زوليب")

    def test_template_translations(self) -> None:
        translations = ProductNameTranslations
        self.assertEqual(translations.gettext("Log in to Zulip"), "Log in to Diwan")
        self.assertEqual(translations.ngettext("Zulip", "Zulips", 1), "Diwan")
        self.assertEqual(translations.pgettext("context", "Zulip"), "Diwan")
        self.assertEqual(translations.npgettext("context", "Zulip", "Zulips", 1), "Diwan")

    def test_names_in_pages(self) -> None:
        response = self.client_get("/login/")
        self.assert_in_success_response(["<title>Log in | Diwan</title>"], response)
        self.assert_in_success_response(["Log in to Diwan"], response)

        # Names chosen by users are left alone.
        realm = Realm.objects.get(string_id="zulip")
        realm.name = "Zulip fans"
        realm.save(update_fields=["name"])
        self.assert_in_success_response(["Zulip fans"], self.client_get("/login/"))

    def test_default_channel_name(self) -> None:
        self.assertEqual(str(Realm.ZULIP_DISCUSSION_CHANNEL_NAME), "Diwan")
        self.assertEqual(str(Realm.ZULIP_UPDATE_ANNOUNCEMENTS_TOPIC_NAME), "Diwan updates")
