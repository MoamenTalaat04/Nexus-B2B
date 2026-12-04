import Link from "next/link";
import { Check } from "lucide-react";
import { SectionContainer } from "@/components/shared/section-container";
import { SectionHeading } from "@/components/shared/section-heading";
import { AuroraText } from "@/components/ui/aurora-text";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { BorderBeam } from "@/components/ui/border-beam";
import { PLANS } from "@/config/plans";
import { siteConfig } from "@/config/site";
import { MotionReveal } from "@/lib/libraries/motion";


export function PricingSection() {
  return (
    <SectionContainer id="pricing" className="bg-background">
      <SectionHeading
        title={
          <>
            Choose the right starting point for your{" "}
            <AuroraText colors={["#079669", "#65A30D", "#84CC16", "#10B981"]} speed={1.2} className="font-extrabold">
              growth.
            </AuroraText>
          </>
        }
        description="Simple monthly plans in USD. Every plan starts with a free trial."
      />

      <div className="mt-12 grid gap-6 lg:grid-cols-3">
        {PLANS.map((plan, idx) => (
          <MotionReveal key={plan.id} delay={idx * 0.08}>
            <Card
              className={`relative flex h-full flex-col justify-between overflow-hidden rounded-2xl bg-card ${
                plan.recommended
                  ? "border-transparent shadow-lg shadow-emerald-950/10"
                  : "border-border shadow-xs"
              }`}
            >
              {plan.recommended && (
                <BorderBeam
                  duration={6}
                  size={400}
                  reverse
                  borderWidth={2}
                  colorFrom="#10B981"
                  colorTo="#84CC16"
                />
              )}
              <CardHeader>
                <div className="flex items-center justify-between">
                  <CardTitle className="text-lg font-bold text-foreground">{plan.name}</CardTitle>
                  {plan.recommended && (
                    <Badge className="border-0 bg-gradient-to-r from-[#10B981] to-[#84CC16] font-bold text-[#032219]">
                      Recommended
                    </Badge>
                  )}
                </div>
                {plan.custom ? (
                  <p className="mt-2 text-2xl font-extrabold text-foreground">Custom Pricing</p>
                ) : (
                  <p className="mt-2 text-3xl font-extrabold text-foreground">
                    ${plan.baseMonthlyUsd}
                    <span className="text-sm font-medium text-muted-foreground"> / month</span>
                  </p>
                )}
                <p className="mt-1 text-sm text-muted-foreground">{plan.description}</p>
              </CardHeader>

              <CardContent className="space-y-3">
                <div className="space-y-1.5 rounded-xl border border-border/70 bg-surface/60 p-3 text-sm">
                  {plan.quotas.map((q) => (
                    <div key={q.label} className="flex items-center justify-between">
                      <span className="text-muted-foreground">{q.label}</span>
                      <span className="font-bold text-foreground">{q.value}</span>
                    </div>
                  ))}
                </div>
                {plan.features.map((feat) => (
                  <div key={feat} className="flex items-start gap-2.5 text-sm text-foreground">
                    <Check className="mt-0.5 size-4 shrink-0 text-primary" />
                    <span>{feat}</span>
                  </div>
                ))}
              </CardContent>

              <CardFooter>
                <Button
                  className={`w-full rounded-full font-bold ${
                    plan.recommended
                      ? "bg-gradient-to-r from-[#10B981] to-[#84CC16] text-[#032219] transition-opacity hover:opacity-90"
                      : "bg-surface text-foreground hover:bg-surface-secondary"
                  }`}
                  render={<Link href={siteConfig.links.register}>Start Free Trial</Link>}
                />
              </CardFooter>
            </Card>
          </MotionReveal>
        ))}
      </div>
    </SectionContainer>
  );
}

