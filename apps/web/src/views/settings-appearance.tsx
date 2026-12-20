import { AppearanceSettings } from "@/components/appearance-settings";
import { Page } from "@/components/page";
import { SettingsNav, SettingsSection } from "@/components/settings-shell";

export function AppearancePage() {
  return (
    <Page
      title="Appearance"
      description="Theme, density, accent colour, charts, navigation and motion. Everything updates live and is saved in this browser."
    >
      <SettingsNav />
      <div className="bits-stagger grid max-w-4xl gap-4 lg:grid-cols-[minmax(0,1fr)_17rem]">
        <SettingsSection
          title="Interface"
          description="Choose how Projects looks and feels. Appearance preferences travel with your workspace when you are signed in."
        >
          <AppearanceSettings />
        </SettingsSection>
        <aside className="flex flex-col gap-4">
          <SettingsSection title="Quick tips">
            <ul className="space-y-3 text-sm leading-5 text-muted-foreground">
              <li>
                <span className="font-medium text-foreground">Light or dark.</span> System follows your operating system automatically.
              </li>
              <li>
                <span className="font-medium text-foreground">Compact density.</span> Fits more rows and columns on screen for triage sessions.
              </li>
              <li>
                <span className="font-medium text-foreground">Accent colour.</span> Recolours primary buttons, highlights and the active navigation state.
              </li>
              <li>
                <span className="font-medium text-foreground">Page effects.</span> Controls animated icons, waves and highlights. Reduced motion is always respected.
              </li>
            </ul>
          </SettingsSection>
          <p className="px-1 text-xs leading-5 text-muted-foreground">
            Looking for the same controls while working? Open the command menu or the sun button in the header for a quick Appearance sheet.
          </p>
        </aside>
      </div>
    </Page>
  );
}
