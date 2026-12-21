"""Pull B25051: b25051_kitchen.  Usage: python pull_b25051.py [--years 2023,2024] [--geos state,county,place,zcta]"""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import acs_engine, specs

if __name__ == '__main__':
    acs_engine.main(specs.SPECS['b25051'])
