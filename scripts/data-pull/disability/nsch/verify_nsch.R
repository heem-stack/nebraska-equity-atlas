# Independent recomputation of the staged NSCH Nebraska estimates (base R only; no code shared with nsch_lib.py).
# Reads the Nebraska CSV extracts, rebuilds each measure from the raw items, and computes for every period x measure x group:
#   p (weighted proportion), Taylor SE (ratio linearization), delete-one-PSU jackknife SE (JKn within strata), Korn-Graubard 95% interval (qbeta, effective n capped at n),
#   unweighted n and cases, weighted numerator/denominator.
# usage: Rscript verify_nsch.R <csv dir> <output csv>
args <- commandArgs(trailingOnly = TRUE)
dir <- args[1]; outf <- args[2]
yrs <- 2016:2025
dat <- lapply(yrs, function(y) read.csv(file.path(dir, sprintf('ne_%d.csv', y)), na.strings = 'NA', stringsAsFactors = FALSE))
names(dat) <- yrs
periods <- c(lapply(yrs, function(y) c(y, y)), list(c(2016, 2019), c(2020, 2022), c(2023, 2025), c(2016, 2025)))

cur <- function(d, a, b) {
  A <- d[[a]]; B <- d[[b]]
  y <- ifelse(A == 2, 0, ifelse(A == 1 & B == 1, 1, ifelse(A == 1 & B == 2, 0, NA)))
  y
}
ever <- function(d, a) ifelse(d[[a]] %in% c(1, 2), as.numeric(d[[a]] == 1), NA)
pres <- function(d, v, yes = 1, all = c(1, 2), within = NULL) {
  y <- ifelse(d[[v]] %in% all, as.numeric(d[[v]] %in% yes), NA)
  if (!is.null(within)) y[!(d[[within[1]]] %in% within[2])] <- NA
  y
}
DIFF <- c('BREATHING', 'SWALLOWING', 'STOMACH', 'PHYSICALPAIN', 'HANDS', 'COORDINATION', 'MEMORYCOND', 'WALKSTAIRS', 'DRESSING', 'ERRANDALONE', 'K2Q43B', 'BLINDNESS')
COND <- c('ALLERGIES_CURR', 'ARTHRITIS_CURR', 'AUTOIMMUNE', 'BLOOD', 'CYSTFIB', 'K2Q41B', 'DIABETES_CURR', 'DOWNSYN', 'FASD', 'GENETIC', 'HEADACHE_CURR', 'HEART_CURR', 'K2Q30B', 'K2Q31B',
          'K2Q32B', 'K2Q33B', 'K2Q34B', 'K2Q35B', 'K2Q36B', 'K2Q37B', 'K2Q38B', 'K2Q40B', 'K2Q42B', 'K2Q60B', 'K2Q61A')
expanded <- function(d) {
  nd <- Reduce(`+`, lapply(DIFF, function(v) as.integer(d[[v]] %in% 1)))
  nc <- Reduce(`+`, lapply(COND, function(v) as.integer(d[[v]] %in% 1)))
  ifelse(d$SC_CSHCN %in% c(1, 2), as.numeric(d$SC_CSHCN == 1 | (nd >= 1 & nc >= 1)), NA)
}
measures <- list(
  cshcn = function(d) ifelse(d$SC_CSHCN %in% c(1, 2), as.numeric(d$SC_CSHCN == 1), NA),
  asd_current = function(d) cur(d, 'K2Q35A', 'K2Q35B'),
  adhd_current = function(d) cur(d, 'K2Q31A', 'K2Q31B'),
  developmental_delay_current = function(d) cur(d, 'K2Q36A', 'K2Q36B'),
  intellectual_disability_current = function(d) cur(d, 'K2Q60A', 'K2Q60B'),
  learning_disability_current = function(d) cur(d, 'K2Q30A', 'K2Q30B'),
  speech_language_current = function(d) cur(d, 'K2Q37A', 'K2Q37B'),
  anxiety_current = function(d) cur(d, 'K2Q33A', 'K2Q33B'),
  depression_current = function(d) cur(d, 'K2Q32A', 'K2Q32B'),
  behavior_conduct_current = function(d) cur(d, 'K2Q34A', 'K2Q34B'),
  tourette_current = function(d) cur(d, 'K2Q38A', 'K2Q38B'),
  epilepsy_current = function(d) cur(d, 'K2Q42A', 'K2Q42B'),
  cerebral_palsy_ever = function(d) ever(d, 'K2Q61A'),
  down_syndrome_ever = function(d) ever(d, 'DOWNSYN'),
  hearing_problems = function(d) pres(d, 'K2Q43B'),
  vision_problems = function(d) pres(d, 'BLINDNESS'),
  cshcn_insured = function(d) pres(d, 'CURRCOV', within = c('SC_CSHCN', 1)),
  cshcn_personal_doctor = function(d) pres(d, 'K4Q04_R', yes = c(1, 2), all = c(1, 2, 3), within = c('SC_CSHCN', 1)),
  cshcn_usual_sick_care = function(d) pres(d, 'K4Q01', within = c('SC_CSHCN', 1)),
  cshcn_expanded = expanded
)
for (b in c('asd_current', 'adhd_current', 'anxiety_current', 'depression_current', 'behavior_conduct_current')) measures[[paste0(b, '_3_17')]] <- measures[[b]]
agemin <- function(m) if (grepl('_3_17$', m)) 3 else 0
groupmask <- function(d) {
  r <- d$SC_RACE_R; h <- d$SC_HISPANIC_R
  list(all = rep(TRUE, nrow(d)), white = r == 1 & h == 2, black = r == 2 & h == 2, hispanic = h == 1, asian = r == 4 & h == 2,
       aian = r == 3 & h == 2, nhpi = r == 5 & h == 2, multiracial = r == 7 & h == 2)
}
res <- list(); k <- 0
for (per in periods) {
  ys <- per[1]:per[2]
  need <- c('STRATUM', 'HHID', 'FWC', 'SC_AGE_YEARS', 'SC_RACE_R', 'SC_HISPANIC_R', 'SC_CSHCN', 'CURRCOV', 'K4Q04_R', 'K4Q01', 'DOWNSYN', 'BLINDNESS', 'K2Q43B', 'K2Q61A',
            paste0('K2Q', c(30, 31, 32, 33, 34, 35, 36, 37, 38, 42, 60), 'A'), paste0('K2Q', c(30, 31, 32, 33, 34, 35, 36, 37, 38, 42, 60), 'B'), DIFF, COND)
  need <- unique(need)
  d <- do.call(rbind, lapply(as.character(ys), function(y) { x <- dat[[y]]; for (v in need) if (!(v %in% names(x))) x[[v]] <- NA; x[, need] }))
  d$w <- d$FWC / length(ys)
  d$st <- ifelse(as.character(d$STRATUM) == '2A', '2', as.character(d$STRATUM))
  key <- paste(d$st, d$HHID)       # PSU within stratum
  nrows <- nrow(d)
  psu_st <- tapply(d$st, d$HHID, function(x) unique(x))
  stopifnot(all(lengths(psu_st) == 1))
  nst <- length(unique(d$st)); npsu <- length(unique(d$HHID)); dfd <- npsu - nst
  g <- groupmask(d)
  for (m in names(measures)) {
    yv <- measures[[m]](d)
    for (gr in names(g)) {
      inc <- g[[gr]] & !is.na(yv) & d$SC_AGE_YEARS >= agemin(m)
      n <- sum(inc); kk <- sum(inc & yv == 1, na.rm = TRUE)
      rec <- list(period = paste0(per[1], '-', per[2]), measure = m, race = gr, n = n, k = kk, p = NA, se_taylor = NA, se_jk = NA, lo = NA, hi = NA, wnum = NA, wden = NA, neff = NA)
      if (n >= 30 && kk > 0) {
        wi <- ifelse(inc, d$w, 0); yy <- ifelse(is.na(yv), 0, yv)
        A <- sum(wi * yy); B <- sum(wi); p <- A / B
        # PSU-level numerator / denominator totals (linearization scores) --------------------------------
        a_j <- tapply(wi * yy, d$HHID, sum); b_j <- tapply(wi, d$HHID, sum)
        stj <- tapply(d$st, d$HHID, function(x) x[1])
        s_j <- (a_j - p * b_j) / B
        nh <- table(stj)[stj]; nh <- as.numeric(nh)
        # variance: sum over strata of n/(n-1) * sum (s_j - mean_h)^2   (strata with one PSU contribute 0)
        mh <- ave(as.numeric(s_j), stj, FUN = mean)
        vt <- sum(ifelse(nh > 1, nh / (nh - 1) * (s_j - mh)^2, 0))
        # delete-one-PSU jackknife within strata (JKn) via replicate totals ----------------------------
        Ah <- ave(as.numeric(a_j), stj, FUN = sum); Bh <- ave(as.numeric(b_j), stj, FUN = sum)
        Arep <- A - Ah + (Ah - a_j) * nh / (nh - 1); Brep <- B - Bh + (Bh - b_j) * nh / (nh - 1)
        prep <- Arep / Brep
        vj <- sum(ifelse(nh > 1, (nh - 1) / nh * (prep - p)^2, 0))
        # Korn-Graubard -----------------------------------------------------------------------------
        neff <- if (vt > 0) p * (1 - p) / vt * (qt(0.025, nrows - 1) / qt(0.025, dfd))^2 else n
        neff <- min(neff, n)
        x <- neff * p
        lo <- if (x <= 0) 0 else qbeta(0.025, x, neff - x + 1)
        hi <- if (x >= neff) 1 else qbeta(0.975, x + 1, neff - x)
        rec[c('p', 'se_taylor', 'se_jk', 'lo', 'hi', 'wnum', 'wden', 'neff')] <- list(p, sqrt(vt), sqrt(vj), lo, hi, A, B, neff)
      }
      k <- k + 1; res[[k]] <- as.data.frame(rec)
    }
  }
}
write.csv(do.call(rbind, res), outf, row.names = FALSE)
cat('rows', k, '\n')
