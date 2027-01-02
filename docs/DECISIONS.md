# Decisions

The decisions in force, in short form. Numbers never change. The full text with reasons, evidence and history is in [the archive](archive/DECISIONS-FULL-2026-12-24.md), which is not edited any more. Add a new decision here with the next free number, in one to three lines; put the reasons in its pull request.

## Foundations (M1)

1. **Testnet values come from the LLD and the facts file.**
2. **The testnet 393 metadata snapshot is committed as a test fixture.** (changed by 292)
3. **ErcDecimalsBelowLocal reads "Moving USDT is not set up on this network".**
4. **Both overflow limits take both reserves, so every formula step is bounded.**
5. **The smallest quote uses the exact inverse and a binary search.**
6. **get_amount_in's checked_add needs no branch; the pallet's deposit check is kept.**
7. **The transaction machine implements the full LLD 3.9 state table.**
8. **The status file's off list is honoured in normal mode too.**
9. **Status signatures (sr25519, ed25519) are really checked.** (changed by 262)
10. **Cross-check and deviation rules are pure code in src/core/quotes.**
11. **Testnet Move uses pinned Sepolia values.** (changed by 191)
12. **pool.account is part of the network config.**
13. **The CSP allows blob workers only when hbSdkWorker is on.**
14. **Superseded by 285.** Link preview image.
15. **Fonts are self-hosted Inter files; no font comes from another site.** (changed by 54)
16. **Superseded by 42.** TanStack Query.
17. **chain/liteRead.ts is not built; the codecs live in src/core/encoding.**
18. **Source imports use .ts extensions so Node can run config and core directly.** (changed by 115, 255)
19. **All packages come from the npm registry, pinned exactly.**
20. **Our own lockfile-audit.mjs replaces lockfile-lint and osv-scanner.**
21. **src/core has 100% coverage.** (changed by 313)
22. **Overrides pin every loose spec that names an installed package.**
23. **Two error texts are worded to pass the banned-words list.**
24. **Copy bans "block" and the listed signing and finality word forms.**
25. **txExtensions.ts is the explorer module, run with the explorer's tests.**
26. **The wallet session is the explorer's, with renamed storage keys.**
27. **Two builds of one tree are byte-identical on the build machine.**
28. **The licence is Apache-2.0 in package.json and LICENSE.**
29. **A status bypass exists only in testnet development builds; a guard checks dist.**
30. **The app calls connect() itself and waits for open, error or close.**
31. **A retracted block clears "included", so the era check can still end it.**
32. **Invalid settings block the whole app with one screen.**
33. **CI runs check and reproducibility with no secrets.** (changed by 238)
34. **@polkadot/keyring is a dev dependency.**

## Swap and pool (M2, M3)

35. **Pre-flight runs checks that no amount can fix first.**
36. **A fee shortfall names the whole gap, including the keep-alive minimum.**
37. **The below-minimum pre-flight covers PDEX and USDT minimums above 1.**
38. **Fee in USDT stays behind its flag, off.**
39. **Quotes are cross-checked against independent RPC endpoints.**
40. **Stored reserves can only ask for one more look, never refuse.**
41. **The wallet gets the reviewed call byte for byte.**
42. **No TanStack Query; Swap state is a plain SwapController store.**
43. **Extensions are read from window.injectedWeb3, without a library.**
44. **Testing Library and happy-dom are exact dev dependencies.**
45. **Superseded by 74.** React Router version.
46. **@polkadot/api loads lazily; a guard bars the test signer from the bundle.**
47. **A canonical link to another origin is allowed; foreign loads are not.**
48. **The brand is Polkadex; mainnet siteUrl is swap.polkadex.ee.** (changed by 53)
49. **New swaps need a verified status file.** (changed by 262)
50. **Activity records are checked again on the network by hash.** (changed by 276)
51. **The testnet metadata snapshot refresh is committed on its own.**
52. **Superseded by 74.** Deferred tool advisories.
53. **The app is named Polkapool; domains stay the Polkadex ones.**
54. **The interface follows UX v2 with Polkadex brand tokens.** (changed by 72)
55. **Typing in "You pay" is exact-in; typing in "You receive" is exact-out.**
56. **One primary button follows a tested state machine.** (changed by 304)
57. **Tracker step labels keep the glossary: no banned words.**
58. **A deposit must mint more than 100 shares; reserves keep token minimums.**
59. **Deposit minimums come from what the pallet takes, not what was typed.**
60. **The reviewed pool call is replayed on a fresh read before the wallet.**
61. **Pool prices get the same cross-check and deviation guard as swaps.**
62. **Withdrawals never ask the status file; deposits ask poolAdd.**
63. **The app refuses a first deposit on both networks.**
64. **Pool has its own price protection setting.**
65. **Pool values are read at one block hash, only while the page is shown.**
66. **Activity records are swap, poolAdd or poolRemove.**
67. **Swap and Pool share the tracker body and modal keyboard handling.**
68. **24 h volume is not built; shares show as whole units.** (changed by 91)
69. **Runtime constants the maths relies on are checked at start and on upgrade.**
70. **A first deposit at the account's consumer limit is refused before the wallet.**
71. **A settled change without a pool event points to the pool position.**
72. **Dark theme only.**
73. **The header shows the live chain connection state on every page.**
74. **Tool and router versions are pinned; CI fails on moderate advisories.**
75. **Across networks is enabled only if the runtime has the HFT send and storages.**

## Wallets, routes and status (M4 to M7)

76. **The picker lists several Polkadex extensions at once, grouped.**
77. **Stale extension answers are dropped; tabs follow each other's wallet changes.**
78. **A new signer for the same address closes an open review.**
79. **Ethereum wallets are found by EIP-6963 and used through their own provider.**
80. **WalletConnect is not shipped; config refuses its flag.**
81. **Phones without a wallet are told to open the page inside a wallet browser.**
82. **Builds precede dist checks; missing files are 404; rollback floor is live.** (changed by 281)
83. **Sell as one approval is a batch_all of swap and send, behind a flag.**
84. **Advisory move caps are set per direction and token in BridgeConfig.** (changed by 277)
85. **Moves to Ethereum round down to the token's decimals, shown in review.**
86. **For tokens marked for the check, a block-listed address or an unreadable check refuses a move; others show "Not checked".**
87. **Buy and Sell routes exist; a typed recipient needs an ownership tick.**
88. **Never used: the full text has no decision 88.**
89. **Never used: the full text has no decision 89.**
90. **"Keep alive" off is opt-in, warned, and reset for exact-out.**
91. **The pool shows sale sizes that move the price by 1%, 2% and 5%.**
92. **Fee in USDT is a spike script only; the flag is off.**
93. **Status shows pool and each transfer direction with the reason.**
94. **A closed move direction links to Status.**
95. **Help answers wallets, timing, return to Ethereum and leftover USDT.**
96. **Help shows the official address, release fingerprint and release links.**

## Quality gates and browser flows (M8 to M10)

97. **Playwright and axe test a production build against an in-memory chain.**
98. **The release ships a normalised npm SBOM, hashed in the manifest.**
99. **Workflow actions are pinned by commit SHA; a guard enforces it.** (changed by 238)
100. **The IPFS pack uses pinned ipfs-car and records the CID beside the CAR.**
101. **First-load size budgets are measured plus 10% and enforced.** (changed by 107)
102. **Private design documents were corrected, not copied into the repo.**
103. **Quality gates do not prove real wallet, live chain or phone behaviour.**
104. **The one-approval sell is off by default on every network.**
105. **The SBOM is written by one pinned npm line; `npm ci` stops first on a wrong npm.**
106. **A route's switch covers every leg of the route.**
107. **The first-load budget was measured again after M9.**
108. **The network indicator's spoken name starts with its visible text.**
109. **Browser flows use a stateful fake chain, apart from the start-up fake.**
110. **The fake chain has its own pool maths, written from the pallet.**
111. **The e2e wallet key stays in the test process.**
112. **The e2e status host signs its file once per test.**
113. **A DOM rehearsal of the browser flows runs in the normal tests.**
114. **The fake chain is simpler than a live one; real wallets are untested there.**
115. **npm ci is the first gate; Node and npm floors are enforced.** (changed by 255)
116. **verify-live reports curl's error and checks name resolution first.**
117. **Ethereum wallet and bridge code stay out of the Swap first load.**
118. **Move review shows contracts, explorer links and Copy.**
119. **Each release has a signed tag carrying the facts.** (changed by 216)
120. **M10 left some low review items open, each with a reason.**
121. **Activity never presents a partial move history as complete.**
122. **Flow tests check price limits computed outside the app.**
123. **The fake chain follows pallet_balances when keep_alive is false.**
124. **M10 low findings are handled, including an honest Move loading message.**
125. **Export says it left out unreadable moves.** (changed by 126)
126. **Unreadable saved rows are set aside verbatim and never deleted.**
127. **Scripts get temporary files from one helper that names a bad TMPDIR.**
128. **A missing file is an uncacheable 404 from the Worker.** (changed by 214, 280)
129. **A chunk that fails to load also offers Reload page.**
130. **The not-found Worker source is part of the release fingerprint.**
131. **Max estimates the fee with a one-token probe quote.**
132. **Confirm reads at one pinned block and never closes silently.** (changed by 134)
133. **A fee that cannot be worked out says so and can be retried.**
134. **Confirm names what it could not read and avoids a stalled head.**

## Activity, saved history and access (M11 on)

135. **Import adds a bounded number of set-aside rows; own rows are kept.**
136. **Signing refuses a transaction extension the app cannot encode.** (see 258)
137. **The chain session is loaded lazily, outside the Swap first load.**
138. **Pool, Activity, Status and Help load on demand with retry.**
139. **Signing readiness is checked on connect and each runtime change.**
140. **A stalled runtime update offers Reload after 30 seconds.**
141. **Polkadex receiving addresses are shown in full and copyable.**
142. **The delivery window is saved with each transfer from the review.**
143. **Activity's empty state requires all saved history to be read and empty.**
144. **Reference copy belongs to the exact record shown.**
145. **Activity search and filters only change the view.**
146. **A manual move check has its own result, apart from the transfer.**
147. **Activity checks share reads and keep newer evidence.**
148. **Saving a result is reported apart from the network outcome.**
149. **A failed first history read needs a reload, not a save retry.**
150. **Saved-swap recovery has its own save status and retry.**
151. **Only the current Activity file read may import records.**
152. **Backup feedback describes the download request and its real scope.**
153. **Copy feedback belongs to the current record and value.**
154. **Busy copy buttons keep focus and describe their message.**
155. **Copy page link keeps origin, path, query and hash.**
156. **The wallet panel closes when focus leaves it.**
157. **Swap settings close on outside focus and keep the protection value.**
158. **Review focus wrapping skips controls in closed Details.**
159. **Review close restores focus only if the dialog still holds it.**
160. **Pool settings close like Swap settings.**
161. **Closing the Ethereum wallet chooser never selects a wallet.**
162. **The bridge screen cancels its own wallet-discovery timer.**
163. **Ethereum choices close when the user moves outside them.**
164. **A late copy failure does not steal focus.**
165. **A wallet-list update keeps the focused option as the Tab stop.**
166. **A typed initial moves wallet focus without selecting.**
167. **Modified or composing keys are ignored by wallet-list navigation.**
168. **Composition key events never dismiss transaction screens.**
169. **Unavailable review controls are not Tab boundaries.**
170. **An empty wallet list does not consume navigation keys.**
171. **A transaction result takes focus only when nothing else has it.**
172. **Recovery drafts belong to one unresolved transfer.**
173. **Saved-swap recovery drafts follow the checkpoint identity.**
174. **Bridge source links follow the network's explorer config.**
175. **Activity search matches configured network names.**
176. **Pool history can be filtered to deposits or withdrawals.**
177. **Activity filters separate approvals from transfer directions.**
178. **Activity status filters keep unknown outcomes as pending.**
179. **Activity sorting changes the view only; newest first by default.**
180. **Wallet typeahead moves focus within 700 ms without selecting.**
181. **A read-only runtime check runs before npm and reports the tool paths.**
182. **Try again moves focus to the main landmark first.**
183. **All code-load retry buttons share one focus rule.**
184. **The reference recovery form also submits with Enter.**
185. **A malformed reference is refused locally, on its field.**

## Bridge, runtime 394 and move safety

186. **The app requires an Ethereum address of exactly 20 bytes.**
187. **Move timeout is per network config; testnet sends 0.** (changed by 302)
188. **Network values live only in src/config, enforced by a guard.**
189. **A read-only check reports runtime 394 readiness; the app gate stays.**
190. **Later chain swap fixes need no app change yet.** (changed by 277)
191. **The registered Sepolia token contracts are pinned in config.**
192. **A contract used by the move is never its Ethereum recipient.**
193. **TokenSent layout for 394 is proven by test.** (changed by 305)
194. **Saved moves keep final state; reload rechecks moves in progress.**
195. **A save merges with what another tab saved.**
196. **Saved moves show without any wallet or connection.**
197. **Saved moves show from storage while the Move controller is absent.**
198. **A conclusive not-found removes a swap once seen in a block.**
199. **A saved move with an unpinned token is kept, flagged, never tracked.**
200. **Dropped, Usurped or non-final failure settles nothing.**
201. **After reconnect, unknown outcomes are rechecked by hash every 10 heads.**
202. **A node refusal after the wallet request ends the move and says what was spent.**
203. **A final send with an unreadable delivery reference ends as unreadable.** (changed by 209)
204. **A typed reference is kept only if the chain has it for this move.**
205. **A replaced or cancelled Ethereum nonce is followed or ended.** (changed by 210)
206. **An unsent staged swap clears; one without reference can be set aside.**
207. **Merging keeps the stored move order.**
208. **A staged swap not found in its final sending window is cleared.**
209. **Failed event reads are bounded; unreadable moves can be checked again.**
210. **A move in reads its nonce at once; unknown reference opens the form.**
211. **A lack of knowledge never replaces a known result.**
212. **An imported file cannot say that nothing was sent.**

## Release and status publishing

213. **One Cloudflare deploy token per network, passed to wrangler only.** (changed by 224)
214. **The status file is in KV, served by the Worker, published on its own.** (changed by 262)
215. **Status key files use a scrypt and AES-256-GCM envelope.**
216. **Mainnet deploys require a signed release tag made beforehand.**
217. **The build checks node_modules against the lockfile, without npm ci.**
218. **Lockfile entries must use the exact registry tarball for name and version.** (changed by 221)
219. **The dependency audit fails closed.**
220. **postbuild applies the same RPC override as Vite.**
221. **The lockfile audit refuses aliased package names.**
222. **The mainnet tag gate trusts only committed signers and remote main.**
223. **wrangler runs with a clean environment after checking config files.**
224. **Deploy and publish scripts prompt for tokens, never read them from env.** (changed by 271)
225. **One publisher at a time; an unserved publish fails.** (changed by 272)
226. **A repeated Move error is announced again; see two other UX choices.**
227. **A passed sending window settles nothing; the result stays unconfirmed.** (changed by 244)
228. **Keep-alive off still keeps the minimum on a wallet with consumers.**
229. **Balance is checked against the signed call's limits before the wallet.**
230. **The swap result is matched on the exact side.** (changed by 257)
231. **The head stall limit is five chain block times.** (changed by 250)
232. **Pool deposit maths overflows exactly where the pallet does.**
233. **A move is unreadable only after two failed event reads.**
234. **The last KV read waits 60 seconds after the write.**
235. **A build is stamped with its commit, or marked dirty.**
236. **Superseded by 263.** Status file minCommit.
237. **Superseded by 251.** Script type checking.
238. **CI actions are pinned by verified commit SHA and image digest.**
239. **Superseded by 252.** Coverage ignore hints.
240. **The secret scan skips only two marked line types.**
241. **Move history is capped at 500; only finished moves are trimmed.**
242. **A hand-checked row stays visible past the fiftieth; counts update later.**
243. **err. copy keys count as used; status expiry stays out of Status.** (changed by 262)
244. **A passed sending window shows its own expiryCheck note.**
245. **With keep-minimum off, a too-small remainder shows 0 PDEX and a warning.**
246. **Enter on Move also does Continue to swap.**
247. **Import adds only moves that fit; it never displaces existing ones.**
248. **Superseded by 263.** minCommit matching rule.
249. **The publish script always reads the sequence floor from KV.** (its deferred connect-src check is 254)
250. **The chain block time is clamped to 1/4 to 4 times the configured one.**
251. **CLI scripts are type-checked in place with JSDoc.**
252. **Exactly two `v8 ignore if` branches are allowed; the archive has the proof that they are unreachable.**
253. **A withdrawal is refused if the pallet's u128 maths would overflow.**
254. **A guard compares CSP connect-src with the network config.**
255. **The Node floor is 22.12.**
256. **A swap leaves the pool its out-token minimum.**
257. **A swap result must match signer, pair and exact side.**
258. **CheckMetadataHash mode 1 is per named wallet; every list is empty.**
259. **Two copies of @noble/hashes in the lockfile are expected.**
260. **A wallet-signed transaction must keep what it was asked to sign.**
261. **Status signing resumes the terminal after the passphrase prompt.**
262. **A signed status file has no expiry; two of three holders sign only to halt or to reopen.** (changed by 264, 311)
263. **The app ignores minCommit; a deploy needs no new signed file.**
264. **Each release sets a minimum status sequence; lower files are a rollback.**
265. **Content guards read text as text and skip binaries; secret scans read all.**
266. **The status sequence floor lives in IndexedDB; no read, no swap.** (changed by 275)
267. **Deploy test output goes to a temp file, then to the log.**
268. **Superseded by 278.** Faucet Worker failure log lines; testnet keeps Workers Logs on.
269. **Superseded by 278.** Faucet Worker upstream.
270. **Mainnet stores no Cloudflare invocation logs, only trimmed Worker console lines; testnet is unchanged.**
271. **Testnet can deploy from a manual, approved GitHub Actions run; the status file, mainnet, tags and rollback stay manual.**
272. **Publish read-back retries stale KV; only confirmed reads are recorded.**
273. **Live bridge evidence is scripted through the app's own bridge code.**
274. **The round-trip script is dry unless --send passes every check.** (changed by 279, 288)
275. **Status is re-read every 20 s; each answer holds 30 s and rechecks screens.**
276. **Records in progress are read once a block until settled.**
277. **Moves are limited to 2,500 USDT each way; PDEX has no limit.**
278. **The testnet faucet page calls the faucet host directly; no Worker relay.**
279. **The live round-trip cap is 5 tUSDT per leg.**
280. **Our own "Report a problem" form goes through the site's Worker to Slack.** (changed by 297)
281. **wrangler is pinned to 4.156.2.**
282. **Three runtime 394 bridge errors have their own messages.**
283. **Startup ends after 30 s without answers or 3 minutes; metadata wait pauses.**
284. **A Sepolia to Polkadex move is free exactly when the relayer fee is zero.**
285. **Each tab has a share address and its own link preview.** (changed by 289)
286. **A rate-limited Sepolia read is retried once, within three seconds.**
287. **The last check runs again right before the wallet extension is asked.**
288. **The round-trip script enforces the release floor and keeps its own.**
289. **Share pages are byte-checked; `test/helpers/ogImages.ts` pins images and text, and `test/unit/shareImages.test.ts` checks pins; it does not read text from pixels, so compare the copy with the image visually.**
290. **Docs-only pull requests run only the docs checks.**
291. **Daily testnet evidence follows the deployed release.**
292. **Browser flows default to runtime 394 and keep 393 controls.**
293. **Publish exactly the status bytes approved at the prompt.**
294. **A monitor without history verifies signed status once.**
295. **Reports can be sent only from the network's official site.**
296. **Importing Activity keeps local outcomes and fills free slots only.**
297. **A Feedback tab opens the report with one optional screenshot.**
298. **A delivered move to Sepolia offers token import.**
299. **The connected wallet menu in the header shows balances.**
300. **Shared payout capacity check before moving out is built; off on Sepolia.**

### Route selection

301. **The route picker chooses a journey by token and network.**
302. **Bandwidth is checked by sender; launch transfers use timeout 0.**
303. **Focused controls are scrolled below the sticky top bar.**
304. **The Swap button always names the next step or the reason it is off.**
305. **Testnet keeps the direct transfer fee calculation.**
306. **Explorer links need the final block and stay on one network.**
307. **The daily relayer check follows every transfer in its window.**

## Mainnet trial and launch rules

308. **A look-only mainnet preview may run before launch; it cannot sign.**
309. **First mainnet test: listed wallets only, 10 USDT a swap, no bridge; deposits have no amount limit and withdrawals are never stopped.**
310. **While limited, every page says who may trade and the swap limit.**
311. **On mainnet one person can halt and reopen using pre-signed files.**
312. **Launch fees are PDEX only, no free PDEX; warn before USDT arrives alone.**
313. **Testing and review follow risk: MONEY, NORMAL or LIGHT.**
314. **The live mainnet app is checked once a day from the first signed mainnet tag; failures and one weekly PASS go to issue 496.**
315. **The signed status file can stop new operations by country, with an empty list at launch. An unknown country is stopped too while a list is in use. Withdrawals, Activity and tracking never ask.**
316. **The app shows the number of its release.** Until v0.23.0 it always showed 0.1.0. The tag script refuses a tag that differs from `package.json`.
317. **A high price change is said in a box above the Swap button, with or without a wallet.** The review still asks to confirm it.
318. **The Swap button says "Connect your Polkadex wallet".** The CEO chose one word for wallets on 29 December 2026. It replaces "Link wallet" of 304 and stays at grade five.
319. **Swapping with an Ethereum wallet offers two choices, Buy PDEX and Sell PDEX (#520).** They replace the From and To groups of 301, which offered four options for two journeys. The checks behind them are unchanged.
320. **Status answers first, in one line (#522).** It says all is open only when every part was read and is open, and it asks the same checks as the Swap and Pool pages. Swaps and pool deposits have separate rows, because each has its own switch.
321. **On Other Networks an arrow between the two panels switches the direction (#540).** It replaces the "Networks to use" list, which testers did not find. Each connect button sits beside its own network and each token names the network of its own side (#539). A closed way still cannot be chosen, and a switch still clears the amount.
322. **One test network sign at a time (#541).** While the notice at the top is open, the label next to Connect wallet is left out. Closing the notice brings the label back. The connection state always shows.
323. **A failure is drawn at the step it happened in (#545).** A wallet that does not answer fails the first step. A tick means that the step took place.
324. **A swap that would bring nothing is refused before the review (#546).** It names the least that works. The review shows an exact amount to pay with every digit.
325. **Both tokens name their network in every token box (#551).** The second line "Tether USD" is gone: Swap and Pool describe a token the same way.
