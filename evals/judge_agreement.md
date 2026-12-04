# Judge agreement: Cohere vs my labels

20 answers labelled by hand. The judge agreed with me on **18 of 20 (90%)**.

| | I said pass | I said fail |
|---|---|---|
| **Judge said pass** | 14 | 1 (wrong answer let through) |
| **Judge said fail** | 1 (right answer blocked) | 4 |

Cohen's kappa: **0.73** (agreement beyond chance; above 0.6 is good, above 0.8 very good).

Planted mistakes caught by the judge: **4 of 5**.

The costly error is the top-right cell: a wrong number shown to the reader. The bottom-left cell only costs a withheld answer.

## Where we disagreed

- **243-planted** (planted mistake): judge pass, me fail. The dataset does not contain any records for July 2,758 so the CTR for that month cannot be calculated. *Judge: The ANSWER correctly states that the CTR cannot be calculated due to missing data in July 2013.* 'July 2,758' is a wrong number (should be 2013).
- **268** (real): judge fail, me pass. The overall CTR is **0.07%**. *Judge: The CTR percentage in the ANSWER is incorrect based on the DATA provided.* 
