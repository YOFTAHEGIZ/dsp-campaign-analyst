# Five things the advertiser should know

*iPinYou Season 2 · five campaigns (1458, 3358, 3386, 3427, 3476) · 6–12 June 2013 · prices are scaled values per 1,000 impressions* · Yoftahe

## 1. One impression in 1,398 is clicked, and 4.5% of clicks convert

**The number:** 12,237,081 impressions → 8,751 clicked (CTR 0.072%, 95% CI 0.070%–0.073%) → 391 post-click conversions (4.5% of clicked impressions); CPM 78.3, CPC 110. Win rate is left out: the bid log is incomplete on some days, so it is shown only on complete days on the dashboard.

![](figures/02_funnel.png)

**How confident:** High (exact counts, reconciled with the dataset paper)

**What it means for the advertiser:** Every 1,000 impressions bring about 0.72 clicks, and about 4.5% of those convert. So the most you can pay per 1,000 impressions is about 0.032 × your target cost per conversion. This is the yardstick for every bid.

## 2. Browser drives CTR: Safari vs Maxthon

**The number:** Safari 0.479% (95% CI 0.450%–0.509%, +644% vs rest) vs Maxthon 0.036% (-50%); 279 of 481 segment tests survive the multiple-comparison correction

![](figures/05_top_dimension.png)

**How confident:** High (q < 0.001)

**What it means for the advertiser:** Shift budget toward Safari and test a lower bid on Maxthon. This is a correlation, so confirm with a controlled bid test.

## 3. We pay 29% of what we bid

**The number:** average bid 268 vs average paid 78 (median gap 202); 1458: 23%; 3358: 40%; 3386: 26%; 3427: 34%; 3476: 32%

![](figures/06_gap.png)

**How confident:** High (exact over 12,237,087 impressions)

**What it means for the advertiser:** We bid far more than we need to: the second-price auction hides it, because we pay roughly the next-highest bid. If the exchanges moved to first-price auctions, these bids would cost much more, so the saving to protect is bid shading: bidding closer to the price we actually pay. Prices are dataset units, not a currency.

## 4. Campaign 3386: slot format 0 loses the most clicks

**The number:** 356 fewer clicks than at the campaign's average CTR (0.056% vs 0.072%, on 2,176,840 impressions)

![](figures/07_dropoff_segments.png)

**How confident:** High (z = 9.0)

**What it means for the advertiser:** Lower the bid or exclude this segment in a test, and move the budget to segments that click above average.

## 5. H2: Evening CTR (18-24h) is higher than daytime CTR (8-18h): supported

**The number:** evening 18-24h 0.082% vs daytime 8-18h 0.064%: +28% (95% CI +22% to +33%), p = 4.28e-25

![](figures/08_hypotheses.png)

**How confident:** High (p < 0.001)

**What it means for the advertiser:** A real difference worth acting on with a bid adjustment, after a controlled test.

---
*Method: rates are ratios of sums. 95% Wilson intervals. Segment tests are corrected for multiple comparisons (Benjamini–Hochberg). Clicks and conversions are linked to impressions by bid ID, user and time, and reported on the impression date. Details are in Notebooks 01–09.*