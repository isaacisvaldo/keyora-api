# Input: Compose project label, network label, then IPAM subnets, separated by "|".
BEGIN { FS = "|" }

function ipv4(address, parts, i, number) {
  if (split(address, parts, ".") != 4) return -1
  number = 0
  for (i = 1; i <= 4; i++) {
    if (parts[i] !~ /^[0-9]+$/ || parts[i] > 255) return -1
    number = number * 256 + parts[i]
  }
  return number
}

function dotted(number) {
  return sprintf("%d.%d.%d.%d", int(number / 16777216), int(number / 65536) % 256,
    int(number / 256) % 256, number % 256)
}

function overlaps(first, last, i) {
  for (i = 1; i <= networks; i++) {
    if (first <= end[i] && last >= start[i]) return 1
  }
  return 0
}

function print_network(first, prefix) {
  print dotted(first) "/" prefix, dotted(first + 10), dotted(first + 11)
}

{
  for (field = 3; field <= NF; field++) {
    if (split($field, cidr, "/") != 2 || cidr[2] !~ /^[0-9]+$/ || cidr[2] > 32) continue
    address = ipv4(cidr[1])
    if (address < 0) continue
    size = 2 ^ (32 - cidr[2])
    first = int(address / size) * size
    if ($1 == project && $2 == "web_proxy" && size >= 16 && !existing) {
      existing = 1
      current = first
      current_prefix = cidr[2]
    }
    networks++
    start[networks] = first
    end[networks] = first + size - 1
  }
}

END {
  if (existing) {
    print_network(current, current_prefix)
    exit 0
  }

  preferred = ipv4("172.29.97.0")
  if (!overlaps(preferred, preferred + 255)) {
    print_network(preferred, 24)
    exit 0
  }

  # Docker may allocate a larger pool, so test the complete candidate interval.
  first = ipv4("172.16.0.0")
  last = ipv4("172.31.255.0")
  for (candidate = first; candidate <= last; candidate += 256) {
    if (!overlaps(candidate, candidate + 255)) {
      print_network(candidate, 24)
      exit 0
    }
  }

  first = ipv4("10.240.0.0")
  last = ipv4("10.255.255.0")
  for (candidate = first; candidate <= last; candidate += 256) {
    if (!overlaps(candidate, candidate + 255)) {
      print_network(candidate, 24)
      exit 0
    }
  }
  exit 1
}
